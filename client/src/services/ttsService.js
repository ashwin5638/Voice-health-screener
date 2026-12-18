let cachedVoices = [];
let onSpeechEndCallback = null;

function isAvailable() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function loadVoices() {
  if (!isAvailable()) return [];
  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) cachedVoices = voices;
  return cachedVoices;
}

if (isAvailable()) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

function getPreferredLanguages(language) {
  return language === 'hi-IN'
    ? ['hi-IN', 'hi', 'en-IN', 'en-US']
    : ['en-IN', 'en-US', 'en-GB', 'en'];
}

function scoreVoice(voice, language) {
  const preferredLanguages = getPreferredLanguages(language);
  const voiceLang = (voice.lang || '').toLowerCase();
  const voiceName = (voice.name || '').toLowerCase();
  let score = 0;

  // Prefer voices that match the requested language.
  preferredLanguages.forEach((lang, index) => {
    const normalized = lang.toLowerCase();
    if (voiceLang === normalized) score += 100 - index * 10;
    else if (voiceLang.startsWith(normalized)) score += 70 - index * 10;
  });

  // Prefer voices that usually sound more natural on common devices/browsers.
  const naturalHints = ['natural', 'neural', 'online', 'google', 'microsoft', 'apple', 'siri'];
  for (const hint of naturalHints) {
    if (voiceName.includes(hint)) {
      score += 20;
      break;
    }
  }

  // Small bonus for local service (often faster/stable), but don't outweigh language match.
  if (voice.localService) score += 2;

  return score;
}

function pickVoice(language) {
  const voices = loadVoices();
  if (voices.length === 0) return null;

  let bestVoice = voices[0];
  let bestScore = -1;

  for (const voice of voices) {
    const score = scoreVoice(voice, language);
    if (score > bestScore) {
      bestScore = score;
      bestVoice = voice;
    }
  }

  return bestVoice;
}

export function isTTSAvailable() {
  return isAvailable();
}

export function setOnSpeechEnd(callback) {
  onSpeechEndCallback = callback;
}

export function speakText(text, language = 'en-IN') {
  if (!isAvailable()) {
    onSpeechEndCallback?.();
    return;
  }

  window.speechSynthesis.cancel();

  const cleanText = (text || '').trim();
  if (!cleanText) {
    onSpeechEndCallback?.();
    return;
  }

  // Make sure voices are loaded (Chrome sometimes loads them lazily).
  loadVoices();

  const utterance = new SpeechSynthesisUtterance(cleanText);
  const voice = pickVoice(language);

  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  } else {
    utterance.lang = language;
  }

  // Slightly slower and softer sounds less robotic in browser TTS.
  utterance.rate = 0.95;
  utterance.pitch = 1.05;
  utterance.volume = 1;
  utterance.onend = () => onSpeechEndCallback?.();
  utterance.onerror = () => onSpeechEndCallback?.();

  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking() {
  if (!isAvailable()) return;
  window.speechSynthesis.cancel();
}