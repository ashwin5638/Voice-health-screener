const STATUS_COLORS = {
  LISTENING: '#10b981',
  SPEAKING: '#8b5cf6',
  TRANSCRIBING: '#3b82f6',
  THINKING: '#f59e0b',
  IDLE: '#94a3b8',
};

const STATUS_LABELS = {
  LISTENING: 'Listening to your voice...',
  SPEAKING: 'Assistant is speaking...',
  TRANSCRIBING: 'Converting speech to text...',
  THINKING: 'Preparing response...',
  IDLE: 'Ready when you are.',
};

export default function CallControls({ callActive, status, onToggleCall, disabled }) {
  const color = STATUS_COLORS[status] || STATUS_COLORS.IDLE;
  const label = callActive ? STATUS_LABELS[status] || STATUS_LABELS.IDLE : STATUS_LABELS.IDLE;

  return (
    <div className="flex flex-col gap-4">
      <button
        className={`w-full px-6 py-4 text-base font-semibold rounded-full border-none cursor-pointer text-white transition-all duration-200 ${
          callActive
            ? 'bg-gradient-to-br from-red-500 to-red-600 hover:from-red-600 hover:to-red-700'
            : 'bg-gradient-to-br from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
        onClick={onToggleCall}
        disabled={disabled}
      >
        {callActive ? 'End Call' : 'Start Call'}
      </button>

      <div className="bg-slate-50 rounded-xl p-4 border border-slate-100 text-center">
        <p className="text-sm font-medium" style={{ color }}>
          {label}
        </p>
      </div>
    </div>
  );
}