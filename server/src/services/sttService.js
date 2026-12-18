import OpenAI from 'openai';
import { env } from '../config/env.js';

const groq = new OpenAI({
  apiKey: env.GROQ_API_KEY,
  baseURL: 'https://api.groq.com/openai/v1',
});

// Convert raw PCM audio (Float32Array) from browser into a WAV file for Whisper API.
function createWavFile(samples, sampleRate = 16000) {
  const int16 = new Int16Array(samples.length);

  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i])); // clamp audio sample
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  const buffer = new ArrayBuffer(44 + int16.byteLength);
  const view = new DataView(buffer);

  // WAV header (16-bit PCM, mono)
  writeText(view, 0, 'RIFF');
  view.setUint32(4, 36 + int16.byteLength, true);
  writeText(view, 8, 'WAVE');
  writeText(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(view, 36, 'data');
  view.setUint32(40, int16.byteLength, true);

  new Int16Array(buffer, 44).set(int16);
  return new File([buffer], 'audio.wav', { type: 'audio/wav' });
}

function writeText(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function normalizeLanguage(language) {
  const value = (language || '').toLowerCase();
  if (value.startsWith('hi')) return 'hi';
  if (value.startsWith('en')) return 'en';
  return '';
}

export async function transcribeAudio(audioSamples, options = {}) {
  if (!audioSamples || audioSamples.length === 0) {
    return { text: '', language: 'unknown' };
  }

  const file = createWavFile(audioSamples, 16000);
  const preferredLanguage = normalizeLanguage(options.language);

  const request = {
    model: 'whisper-large-v3-turbo',
    file,
    response_format: 'verbose_json',
    temperature: 0,
  };

  // If we already detected language earlier, pass it to improve accuracy.
  if (preferredLanguage) request.language = preferredLanguage;

  const result = await groq.audio.transcriptions.create(request);

  // Drop segments that Whisper itself flags as likely silence/noise hallucinations.
  const segments = Array.isArray(result?.segments) ? result.segments : null;
  const text = segments
    ? segments
        .filter((s) => (s.no_speech_prob ?? 0) <= 0.75 && (s.avg_logprob ?? 0) >= -1.2)
        .map((s) => s.text || '')
        .join(' ')
        .trim()
    : (result?.text || '').trim();

  return {
    text,
    language: normalizeLanguage(result?.language) || preferredLanguage || 'en',
  };
}

export function getSTTStatus() {
  return env.GROQ_API_KEY ? 'ready' : 'no_api_key';
}