let cachedVoices = [];
let onSpeechEndCallback = null;
let speakTimer = null;
let activeUtterance = null;
let activeAudio = null;
let unlockedAudio = null;
let voicesReadyPromise = null;

function isAvailable() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

function loadVoices() {
  if (!isAvailable()) return [];
  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) cachedVoices = voices;
  return cachedVoices;
}

async function ensureVoicesReady(timeoutMs = 1200) {
  if (!isAvailable()) return [];
  const existing = loadVoices();
  if (existing.length > 0) return existing;
  if (voicesReadyPromise) return voicesReadyPromise;

  voicesReadyPromise = new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.speechSynthesis.onvoiceschanged = loadVoices;
      resolve(loadVoices());
    };

    const prev = window.speechSynthesis.onvoiceschanged;
    window.speechSynthesis.onvoiceschanged = () => {
      if (typeof prev === 'function') {
        try { prev(); } catch {}
      }
      loadVoices();
      finish();
    };

    // Trigger voice loading in browsers that populate lazily.
    try { window.speechSynthesis.getVoices(); } catch {}
    setTimeout(finish, timeoutMs);
  }).finally(() => {
    voicesReadyPromise = null;
  });

  return voicesReadyPromise;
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

  // Prefer local OS voices so cloud/online voices don't fail silently offline or behind proxies.
  if (voice.localService) score += 25;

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

// Call from a direct user gesture (Start Call click) to unlock audio & speech on browsers.
export function primeTTS() {
  if (typeof Audio !== 'undefined') {
    try {
      if (!unlockedAudio) unlockedAudio = new Audio();
      // Silent 1-frame WAV unlocks HTMLAudioElement autoplay for async WebSocket replies.
      unlockedAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      unlockedAudio.volume = 0;
      unlockedAudio.play().catch(() => {});
    } catch {}
  }
  if (!isAvailable()) return;
  try {
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
    }
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    u.rate = 1;
    u.pitch = 1;
    window.speechSynthesis.speak(u);
  } catch {
    // ignore
  }
}

export async function speakText(text, language = 'en-IN') {
  if (!isAvailable()) {
    onSpeechEndCallback?.();
    return;
  }

  if (speakTimer) {
    clearTimeout(speakTimer);
    speakTimer = null;
  }

  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
    try { window.speechSynthesis.cancel(); } catch {}
  }

  const cleanText = (text || '').trim();
  if (!cleanText) {
    onSpeechEndCallback?.();
    return;
  }

  try {
    // Make sure voices are loaded (Chrome sometimes loads them lazily).
    await ensureVoicesReady();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    activeUtterance = utterance;
    const voice = pickVoice(language);

    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || language;
    } else {
      utterance.lang = language;
    }

    // Slightly brisker and brighter so browser TTS fallback sounds energetic.
    utterance.rate = 1.15;
    utterance.pitch = 1.1;
    utterance.volume = 1;

    let done = false;
    let keepAlive = null;
    let watchdog = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (keepAlive) clearInterval(keepAlive);
      if (watchdog) clearTimeout(watchdog);
      if (activeUtterance === utterance) activeUtterance = null;
      onSpeechEndCallback?.();
    };

    utterance.onend = finish;
    utterance.onerror = (e) => {
      const err = e?.error;
      if (err && err !== 'interrupted' && err !== 'canceled') {
        console.error('[TTS] Error:', err);
        if (voice && !done) {
          done = true;
          if (keepAlive) clearInterval(keepAlive);
          if (watchdog) clearTimeout(watchdog);
          if (activeUtterance === utterance) activeUtterance = null;
          // Retry once with browser default voice if the selected voice failed.
          const fallback = new SpeechSynthesisUtterance(cleanText);
          fallback.lang = language;
          fallback.rate = 0.95;
          fallback.pitch = 1.05;
          fallback.volume = 1;
          fallback.onend = () => onSpeechEndCallback?.();
          fallback.onerror = () => onSpeechEndCallback?.();
          activeUtterance = fallback;
          try {
            window.speechSynthesis.speak(fallback);
            return;
          } catch {}
        }
      }
      finish();
    };

    // Failsafe: if browser never fires onend/onerror, don't leave UI stuck.
    const approxMs = Math.max(4000, cleanText.length * 90);
    watchdog = setTimeout(() => {
      if (done) return;
      console.warn('[TTS] Watchdog timeout, releasing speech state.');
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
      finish();
    }, approxMs + 2000);

    // Delay avoids cancel()->speak() races that can silently drop speech in some browsers.
    speakTimer = setTimeout(() => {
      speakTimer = null;
      try {
        // Some browsers start paused/stuck; resume before speaking.
        try { window.speechSynthesis.resume(); } catch {}
        window.speechSynthesis.speak(utterance);
        // iOS/Safari sometimes needs a second resume after speak().
        setTimeout(() => { try { window.speechSynthesis.resume(); } catch {} }, 250);

        // If the browser silently dropped the utterance for a specific voice, retry with default voice.
        if (voice) {
          setTimeout(() => {
            if (done || window.speechSynthesis.speaking || window.speechSynthesis.pending) return;
            done = true;
            if (keepAlive) clearInterval(keepAlive);
            if (watchdog) clearTimeout(watchdog);
            const fallback = new SpeechSynthesisUtterance(cleanText);
            fallback.lang = language;
            fallback.rate = 0.95;
            fallback.pitch = 1.05;
            fallback.volume = 1;
            fallback.onend = () => {
              if (activeUtterance === fallback) activeUtterance = null;
              onSpeechEndCallback?.();
            };
            fallback.onerror = () => {
              if (activeUtterance === fallback) activeUtterance = null;
              onSpeechEndCallback?.();
            };
            activeUtterance = fallback;
            try { window.speechSynthesis.speak(fallback); } catch { onSpeechEndCallback?.(); }
          }, 600);
        }

        // Chrome bug workaround: long utterances can pause silently.
        keepAlive = setInterval(() => {
          if (done) {
            clearInterval(keepAlive);
            keepAlive = null;
            return;
          }
          if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
            return; // let watchdog/onend handle it
          }
          try {
            if (window.speechSynthesis.paused) window.speechSynthesis.resume();
          } catch {}
        }, 3000);
      } catch (e) {
        console.error('[TTS] speak() threw:', e);
        finish();
      }
    }, 80);
  } catch (e) {
    console.error('[TTS] Failed to speak:', e);
    activeUtterance = null;
    onSpeechEndCallback?.();
  }
}

export async function playAudioBase64(base64, mime = 'audio/mpeg', fallbackText = '', language = 'en-IN') {
  stopSpeaking();
  if (!base64) {
    console.warn('[TTS] No server audio received, falling back to browser TTS.');
    return speakText(fallbackText, language);
  }

  const audio = unlockedAudio || new Audio();
  audio.volume = 1;
  // Set defaultPlaybackRate and apply playbackRate after setting src (setting src resets playbackRate).
  audio.defaultPlaybackRate = 1.22;
  audio.src = `data:${mime};base64,${base64}`;
  audio.playbackRate = 1.22;
  activeAudio = audio;

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (activeAudio === audio) activeAudio = null;
    onSpeechEndCallback?.();
  };

  audio.onended = finish;
  audio.onerror = () => {
    if (activeAudio === audio) activeAudio = null;
    if (!finished) {
      finished = true;
      speakText(fallbackText, language);
    }
  };

  try {
    await audio.play();
  } catch (err) {
    console.error('[TTS] Audio play() failed:', err);
    if (activeAudio === audio) activeAudio = null;
    if (!finished) {
      finished = true;
      speakText(fallbackText, language);
    }
  }
}

export function stopSpeaking() {
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {}
    activeAudio = null;
  }
  if (!isAvailable()) return;
  if (speakTimer) {
    clearTimeout(speakTimer);
    speakTimer = null;
  }
  activeUtterance = null;
  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}