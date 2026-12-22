/** Progress while a recording opens, and the toast message. */
import type { OpenProgress } from '../../../shared/api';
import type { Toast } from '../lib/useToast';

const PHASES: Record<OpenProgress['phase'], string> = {
  probe: 'Reading file…',
  decode: 'Decoding audio…',
  scan: 'Building waveform…',
  hash: 'Checking file…',
  done: 'Opening…',
};

export function OpeningOverlay({ progress }: { progress: OpenProgress }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black/50">
      <div className="w-80 rounded-lg bg-raised p-5 shadow-xl">
        <div className="mb-3 text-gray-200">{PHASES[progress.phase]}</div>
        <div className="h-1.5 overflow-hidden rounded bg-white/10">
          <div
            className={`h-full bg-accent-500 ${progress.fraction === undefined ? 'w-1/3 animate-pulse' : ''}`}
            style={progress.fraction !== undefined ? { width: `${Math.round(progress.fraction * 100)}%` } : undefined}
          />
        </div>
      </div>
    </div>
  );
}

export function ToastView({ toast }: { toast: Toast }) {
  return (
    <div
      data-testid="toast"
      className={`absolute bottom-10 left-1/2 z-30 max-w-[80vw] -translate-x-1/2 rounded px-4 py-2 text-sm shadow-lg ${
        toast.kind === 'error' ? 'bg-red-900/90 text-red-50' : 'bg-slate-700/95 text-gray-50'
      }`}
    >
      {toast.msg}
    </div>
  );
}
