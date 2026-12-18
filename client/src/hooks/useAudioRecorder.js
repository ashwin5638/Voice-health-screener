import { useCallback, useEffect, useRef, useState } from 'react';

const TARGET_SAMPLE_RATE = 16000;
const SPEECH_VOLUME_THRESHOLD = 0.01;
const SILENCE_MS_BEFORE_SEND = 1100;
const MIN_SPEECH_MS = 500;
const MAX_UTTERANCE_MS = 15000;
const PRE_ROLL_CHUNKS = 12; // keep a bit of audio before speech starts (prevents clipped words)

export function useAudioRecorder({ onUtterance, onStatus }) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState(null);

  const audioContextRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const processorRef = useRef(null);
  const sourceRef = useRef(null);

  const recordedChunksRef = useRef([]);
  const preRollChunksRef = useRef([]);
  const isSpeakingRef = useRef(false);
  const speechStartedAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);

  const stopAudioTracks = useCallback(() => {
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (sourceRef.current) {
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
  }, []);

  const sendRecordedAudio = useCallback(() => {
    const chunks = recordedChunksRef.current;
    recordedChunksRef.current = [];
    if (chunks.length === 0) return;

    const sampleRate = audioContextRef.current?.sampleRate || TARGET_SAMPLE_RATE;
    const audio = mergeChunks(chunks, sampleRate, TARGET_SAMPLE_RATE);
    if (audio.length > 0) onUtterance?.(audio, TARGET_SAMPLE_RATE);
  }, [onUtterance]);

  const start = useCallback(async () => {
    setError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone is not supported in this browser.');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      mediaStreamRef.current = stream;

      const audioContext = createAudioContext();
      await audioContext.resume();
      audioContextRef.current = audioContext;

      const source = audioContext.createMediaStreamSource(stream);
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      sourceRef.current = source;
      processorRef.current = processor;

      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        const chunk = new Float32Array(input); // copy buffer before browser reuses it
        const volume = getVolume(chunk);
        const now = performance.now();

        if (volume > SPEECH_VOLUME_THRESHOLD) {
          if (!isSpeakingRef.current) {
            // Start of speech: include a little audio from before detection so first word is not cut.
            isSpeakingRef.current = true;
            speechStartedAtRef.current = now;
            recordedChunksRef.current = [...preRollChunksRef.current, chunk];
            preRollChunksRef.current = [];
          } else {
            recordedChunksRef.current.push(chunk);
          }

          lastSpeechAtRef.current = now;
          return;
        }

        if (isSpeakingRef.current) {
          // Keep a little trailing silence, then send the utterance.
          recordedChunksRef.current.push(chunk);
          const speechDuration = now - speechStartedAtRef.current;
          const silenceDuration = now - lastSpeechAtRef.current;
          const shouldSend =
            (silenceDuration >= SILENCE_MS_BEFORE_SEND && speechDuration >= MIN_SPEECH_MS) ||
            speechDuration > MAX_UTTERANCE_MS;

          if (shouldSend) {
            isSpeakingRef.current = false;
            sendRecordedAudio();
          }
          return;
        }

        // Not speaking yet: keep a small rolling buffer for pre-roll.
        preRollChunksRef.current.push(chunk);
        if (preRollChunksRef.current.length > PRE_ROLL_CHUNKS) {
          preRollChunksRef.current.shift();
        }
      };

      source.connect(processor);
      processor.connect(audioContext.destination);

      setRecording(true);
      onStatus?.('LISTENING');
      return true;
    } catch (err) {
      console.error('[AudioRecorder] Failed to start:', err);
      setError(getMicrophoneErrorMessage(err));
      stopAudioTracks();
      return false;
    }
  }, [onStatus, sendRecordedAudio, stopAudioTracks]);

  const stop = useCallback(async () => {
    if (isSpeakingRef.current) {
      isSpeakingRef.current = false;
      sendRecordedAudio();
    }

    recordedChunksRef.current = [];
    preRollChunksRef.current = [];
    stopAudioTracks();
    setRecording(false);
    onStatus?.('IDLE');
  }, [onStatus, sendRecordedAudio, stopAudioTracks]);

  // Clean up if the component unmounts while recording.
  useEffect(() => stopAudioTracks, [stopAudioTracks]);

  return { recording, error, start, stop };
}

function createAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;

  // Prefer 16kHz to match Whisper and avoid extra resampling when browser supports it.
  try {
    return new AudioContextClass({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    return new AudioContextClass();
  }
}

function getVolume(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

function mergeChunks(chunks, fromRate, toRate) {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Float32Array(totalLength);

  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  if (fromRate === toRate) return merged;
  return resampleAudio(merged, fromRate, toRate);
}

// Simple linear resampling is enough for speech in this MVP.
function resampleAudio(input, fromRate, toRate) {
  const ratio = fromRate / toRate;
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

function getMicrophoneErrorMessage(err) {
  if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
    return 'Microphone permission denied. Please allow mic access and try again.';
  }
  if (err?.name === 'NotFoundError') {
    return 'No microphone found. Please connect a microphone and try again.';
  }
  if (err?.name === 'NotReadableError') {
    return 'Microphone is already in use by another app.';
  }
  return err?.message || 'Failed to start microphone.';
}