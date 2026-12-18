import { useCallback, useEffect, useRef, useState } from 'react';
import CallControls from './components/CallControls.jsx';
import StatusBadge from './components/StatusBadge.jsx';
import Transcript from './components/Transcript.jsx';
import HealthReport from './components/HealthReport.jsx';
import { useWebSocket } from './hooks/useWebSocket.js';
import { useAudioRecorder } from './hooks/useAudioRecorder.js';
import { speakText, stopSpeaking, isTTSAvailable, setOnSpeechEnd } from './services/ttsService.js';

export default function App() {
  const [status, setStatus] = useState('IDLE');
  const [transcript, setTranscript] = useState([]);
  const [report, setReport] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [callActive, setCallActive] = useState(false);

  const isAssistantSpeakingRef = useRef(false);
  const callActiveRef = useRef(false);
  callActiveRef.current = callActive;

  // When browser TTS finishes, go back to listening (if the call is still active).
  useEffect(() => {
    setOnSpeechEnd(() => {
      isAssistantSpeakingRef.current = false;
      if (callActiveRef.current) setStatus('LISTENING');
    });

    return () => {
      setOnSpeechEnd(null);
      stopSpeaking();
    };
  }, []);

  const handleServerMessage = useCallback((message) => {
    switch (message.event) {
      case 'STATUS':
        handleStatusMessage(message.status);
        break;

      case 'TRANSCRIPT_UPDATE':
        setTranscript((prev) => [
          ...prev,
          { role: 'user', text: message.text, language: message.language },
        ]);
        break;

      case 'AGENT_TEXT':
        handleAgentText(message);
        break;

      case 'FINAL_REPORT':
        stopSpeaking();
        isAssistantSpeakingRef.current = false;
        setReport(message);
        break;

      case 'ERROR':
        setErrorMessage(message.message || 'Something went wrong.');
        break;

      default:
        break;
    }
  }, []);

  function handleStatusMessage(nextStatus) {
    // While TTS is still speaking, keep the UI in SPEAKING state.
    if (nextStatus === 'LISTENING' && isAssistantSpeakingRef.current) {
      setStatus('SPEAKING');
      return;
    }
    if (nextStatus === 'SPEAKING') {
      isAssistantSpeakingRef.current = true;
    }
    setStatus(nextStatus);
  }

  function handleAgentText(message) {
    const text = message.text || '';
    const language = message.language === 'hi' ? 'hi-IN' : 'en-IN';

    setTranscript((prev) => [...prev, { role: 'agent', text, language: message.language }]);
    isAssistantSpeakingRef.current = true;
    setStatus('SPEAKING');

    if (isTTSAvailable()) {
      speakText(text, language);
      return;
    }

    // Fallback when browser TTS is unavailable.
    const approxSpeechMs = Math.max(1500, text.length * 60);
    setTimeout(() => {
      isAssistantSpeakingRef.current = false;
      if (callActiveRef.current) setStatus('LISTENING');
    }, approxSpeechMs);
  }

  const { ready: wsReady, send } = useWebSocket({ onMessage: handleServerMessage });

  const handleAudioUtterance = useCallback((samples, sampleRate) => {
    // Don't send the assistant's own spoken audio back to the server.
    if (isAssistantSpeakingRef.current) return;
    send({ event: 'AUDIO_CHUNK', audio: Array.from(samples), sampleRate });
  }, [send]);

  const recorder = useAudioRecorder({
    onUtterance: handleAudioUtterance,
    onStatus: (nextStatus) => {
      // Don't override important server-side statuses.
      setStatus((current) => {
        const busy = current === 'SPEAKING' || current === 'THINKING' || current === 'TRANSCRIBING';
        return busy ? current : nextStatus;
      });
    },
  });

  const toggleCall = useCallback(async () => {
    setErrorMessage('');

    if (callActive) {
      stopSpeaking();
      await recorder.stop();
      send({ event: 'END_CALL' });
      setCallActive(false);
      isAssistantSpeakingRef.current = false;
      return;
    }

    if (!wsReady) {
      setErrorMessage('Not connected to server yet. Please wait a moment and try again.');
      return;
    }

    setTranscript([]);
    setReport(null);
    send({ event: 'START_CALL' });

    const started = await recorder.start();
    if (!started) {
      setErrorMessage(recorder.error || 'Failed to start microphone.');
      return;
    }

    setCallActive(true);
  }, [callActive, recorder, send, wsReady]);

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="max-w-6xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
        <header className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-100 mb-4">
            <svg className="w-8 h-8 text-emerald-600" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z" />
            </svg>
          </div>
          <h1 className="text-3xl font-bold text-slate-800 sm:text-4xl">Voice Health Screener</h1>
          <p className="mt-2 text-sm text-slate-500 max-w-lg mx-auto">
            A preliminary AI intake assistant. This is not a substitute for professional medical advice.
          </p>
        </header>

        <main className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6">
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 h-fit lg:sticky lg:top-6">
            <div className="flex items-center justify-between mb-6">
              <StatusBadge status={status} />
              <span className={`text-xs font-medium ${wsReady ? 'text-emerald-600' : 'text-red-500'}`}>
                {wsReady ? 'Connected' : 'Connecting...'}
              </span>
            </div>

            <CallControls callActive={callActive} status={status} onToggleCall={toggleCall} disabled={!wsReady && !callActive} />

            {errorMessage && (
              <div className="mt-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                {errorMessage}
              </div>
            )}

            {recorder.error && (
              <div className="mt-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm">
                {recorder.error}
              </div>
            )}

            <p className="mt-5 text-xs text-slate-400 leading-relaxed">
              Speak in <span className="font-semibold text-slate-600">English</span> or{' '}
              <span className="font-semibold text-slate-600">Hindi</span>. Pause briefly after each reply.
            </p>
            <p className="mt-2 text-xs text-slate-400 leading-relaxed">
              Tip: use a quiet place, keep the mic close, and say short answers (example: &quot;My name is Ram&quot;, &quot;I have a cold&quot;, &quot;It is moderate&quot;).</p>
          </section>

          <section className="flex flex-col gap-6">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 flex flex-col flex-1 min-h-[400px]">
              <Transcript messages={transcript} />
            </div>

            {report && <HealthReport report={report} />}
          </section>
        </main>

        <footer className="text-center mt-10 pb-6">
          <p className="text-xs text-slate-400">
            STT: Whisper (Groq API) | LLM: Gemini + OpenRouter | TTS: Browser SpeechSynthesis
          </p>
        </footer>
      </div>
    </div>
  );
}