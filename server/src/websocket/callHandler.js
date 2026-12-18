import { transcribeAudio, getSTTStatus } from '../services/sttService.js';
import { generateAgentReply } from '../services/llmService.js';
import { buildReport } from '../services/reportService.js';
import { synthesizeSpeech } from '../services/ttsService.js';

const TARGET_SAMPLE_RATE = 16000;
const MIN_AUDIO_VOLUME = 0.012; // skip silent/background-noise audio
const MIN_UTTERANCE_SECONDS = 0.4; // skip tiny clips

export function createCallHandler(ws) {
  const session = {
    active: false,
    messages: [],
    language: 'en',
    audioQueue: [],
    isProcessing: false,
  };

  ws.on('message', async (rawData) => {
    const message = parseMessage(rawData);
    if (!message) return send(ws, 'ERROR', { message: 'Invalid JSON payload' });

    try {
      if (message.event === 'START_CALL') await handleStartCall(ws, session);
      else if (message.event === 'AUDIO_CHUNK') await handleAudioChunk(ws, session, message);
      else if (message.event === 'END_CALL') await handleEndCall(ws, session);
      else send(ws, 'ERROR', { message: `Unknown event: ${message.event}` });
    } catch (err) {
      console.error('[CallHandler] Error:', err);
      send(ws, 'ERROR', { message: err.message || 'Internal server error' });
    }
  });

  ws.on('close', () => {
    session.active = false;
  });
}

async function handleStartCall(ws, session) {
  session.active = true;
  session.messages = [];
  session.language = 'en';
  session.audioQueue = [];
  session.isProcessing = false;

  send(ws, 'STATUS', { status: 'THINKING', info: `STT: ${getSTTStatus()}` });

  const greeting =
    "Hello, I'm your preliminary health intake assistant. I'll ask a few quick questions to summarise your concern. To begin, what's your name?";

  await sendAgentReply(ws, session, greeting);
}

async function handleAudioChunk(ws, session, message) {
  if (!session.active) return;
  if (!Array.isArray(message.audio) || message.audio.length === 0) return;

  session.audioQueue.push({
    samples: new Float32Array(message.audio),
    sampleRate: message.sampleRate || TARGET_SAMPLE_RATE,
  });

  // If already processing, the chunk will be handled from the queue.
  if (session.isProcessing) return;

  session.isProcessing = true;
  try {
    await processAudioQueue(ws, session);
  } finally {
    session.isProcessing = false;
  }
}

async function processAudioQueue(ws, session) {
  while (session.active && session.audioQueue.length > 0) {
    const next = session.audioQueue.shift();
    const audio = resampleIfNeeded(next.samples, next.sampleRate);

    if (!isUsableAudio(audio)) {
      send(ws, 'STATUS', { status: 'LISTENING' });
      continue;
    }

    send(ws, 'STATUS', { status: 'TRANSCRIBING' });

    const transcript = await transcribeAudio(audio, { language: session.language });
    const text = cleanTranscript(transcript.text);

    if (!text) {
      send(ws, 'STATUS', { status: 'LISTENING' });
      continue;
    }

    session.language = transcript.language || session.language;

    // 1) Show what the user said
    send(ws, 'TRANSCRIPT_UPDATE', { text, language: session.language, role: 'user' });
    session.messages.push({ role: 'user', content: text });

    // 2) Ask LLM for the next intake question
    send(ws, 'STATUS', { status: 'THINKING' });
    const reply = await generateAgentReply(session.messages);

    // 3) Send assistant reply back to client (with server-generated audio)
    await sendAgentReply(ws, session, reply);

    // 4) If the assistant announced the report is ready, generate and send it automatically.
    if (/preparing your report|report will be shown|show your report|रिपोर्ट/i.test(reply)) {
      session.active = false;
      const report = await buildReport(session.messages);
      send(ws, 'FINAL_REPORT', report);
      send(ws, 'STATUS', { status: 'IDLE' });
    }
  }
}

async function sendAgentReply(ws, session, text) {
  session.messages.push({ role: 'assistant', content: text });
  const audio = await synthesizeSpeech(text, session.language);
  send(ws, 'AGENT_TEXT', {
    text,
    language: session.language,
    ...(audio ? audio : {}),
  });
  send(ws, 'STATUS', { status: 'SPEAKING' });
}

async function handleEndCall(ws, session) {
  session.active = false;
  send(ws, 'STATUS', { status: 'THINKING' });

  const report = await buildReport(session.messages);
  send(ws, 'FINAL_REPORT', report);
  send(ws, 'STATUS', { status: 'IDLE' });
}

function parseMessage(rawData) {
  try {
    return JSON.parse(rawData.toString());
  } catch {
    return null;
  }
}

function send(ws, event, data) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify({ event, ...data }));
  }
}

function isUsableAudio(samples) {
  const seconds = samples.length / TARGET_SAMPLE_RATE;
  if (seconds < MIN_UTTERANCE_SECONDS) return false;

  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  const volume = Math.sqrt(sum / samples.length);
  return volume >= MIN_AUDIO_VOLUME;
}

function cleanTranscript(text) {
  const cleaned = (text || '').trim();
  if (!cleaned || cleaned.length <= 1) return '';

  // Ignore common Whisper noise/hallucinations.
  const noise = /^(thank you.*|thanks for watching.*|subscribe.*|bye|you|ok|okay|um|uh|ah|examples?|subtitles?.*|captions?.*|amara\.org.*)$/i;
  if (noise.test(cleaned)) return '';

  // Small MVP fixes for common misheard health phrases.
  return cleaned
    .replace(/\bi have it called\b/i, 'I have a cold')
    .replace(/\bi have cold\b/i, 'I have a cold')
    .replace(/\bi got cold\b/i, 'I have a cold')
    .replace(/\bi'm ordering\b/i, "It's moderate")
    .replace(/\bi am ordering\b/i, "It's moderate");
}

function resampleIfNeeded(input, fromRate) {
  if (fromRate === TARGET_SAMPLE_RATE) return input;

  const ratio = fromRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const sourceIndex = i * ratio;
    const left = Math.floor(sourceIndex);
    const right = Math.min(left + 1, input.length - 1);
    const weight = sourceIndex - left;
    output[i] = input[left] * (1 - weight) + input[right] * weight;
  }

  return output;
}