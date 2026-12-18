import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

// Split text into <=180 char chunks on sentence/word boundaries for Google TTS.
function splitText(text, maxLen = 180) {
  const words = text.trim().split(/\s+/);
  const chunks = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      chunks.push(word.slice(0, maxLen));
      continue;
    }
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxLen) {
      chunks.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

// Offline Windows SAPI fallback when outbound TTS requests time out.
export async function synthesizeWindowsSpeech(text) {
  if (process.platform !== 'win32') return null;

  const ps = [
    'Add-Type -AssemblyName System.Speech;',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
    '$ms = New-Object System.IO.MemoryStream;',
    '$s.SetOutputToWaveStream($ms);',
    '$s.Rate = 2;',
    '$s.Speak($env:TTS_TEXT);',
    '$s.SetOutputToNull();',
    '$s.Dispose();',
    '[Convert]::ToBase64String($ms.ToArray())',
  ].join(' ');

  const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-Command', ps], {
    env: { ...process.env, TTS_TEXT: text },
    maxBuffer: 10 * 1024 * 1024,
    timeout: 10000,
  });

  const base64 = stdout.trim();
  return base64 ? { audioBase64: base64, audioMime: 'audio/wav' } : null;
}

// Synthesize agent text to base64 audio (Google TTS primary, Windows SAPI fallback).
export async function synthesizeSpeech(text, language = 'en') {
  const cleanText = (text || '').trim();
  if (!cleanText) return null;

  const tl = language === 'hi' ? 'hi' : 'en-IN';

  try {
    const chunks = splitText(cleanText);
    const buffers = await Promise.all(
      chunks.map(async (chunk) => {
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(chunk)}&tl=${tl}&client=tw-ob`;
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
      })
    );

    const combined = Buffer.concat(buffers);
    if (combined.length > 0) {
      return { audioBase64: combined.toString('base64'), audioMime: 'audio/mpeg' };
    }
  } catch (err) {
    console.warn('[TTS] Google TTS unavailable, trying local fallback:', err?.message || err);
  }

  try {
    return await synthesizeWindowsSpeech(cleanText);
  } catch (err) {
    console.error('[TTS] Local fallback failed:', err?.message || err);
    return null;
  }
}
