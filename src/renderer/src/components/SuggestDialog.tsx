/**
 * Suggest splits (FR-09): pick how quiet and how long a gap must be; the number of gaps found
 * updates live. The first open analyses the recording once (cached afterwards).
 */
import { useEffect, useRef, useState } from 'react';
import type { ProjectSettings, SessionState, SplitSuggestion } from '../../../shared/api';
import { formatSample } from '../lib/format';

const api = window.api;

interface Props {
  settings: ProjectSettings;
  sampleRate: number;
  onApplied: (state: SessionState) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function SuggestDialog({ settings, sampleRate, onApplied, onClose, onError }: Props) {
  const [thresholdDb, setThreshold] = useState(settings.suggestThresholdDb);
  const [minSilenceSec, setMinSilence] = useState(settings.suggestMinSilenceSec);
  const [preview, setPreview] = useState<SplitSuggestion[] | null>(null);
  const [analysing, setAnalysing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  useEffect(() => api.onAnalysisProgress((f) => setAnalysing(f < 1 ? f : null)), []);

  useEffect(() => {
    const id = ++request.current;
    const t = window.setTimeout(() => {
      api.previewSuggestions({ thresholdDb, minSilenceSec }).then(
        (r) => {
          if (id !== request.current) return;
          setAnalysing(null);
          if (r.ok) setPreview(r.suggestions);
          else onError(r.error);
        },
        (e: unknown) => {
          setAnalysing(null);
          onError(e instanceof Error ? e.message : String(e));
        },
      );
    }, 120);
    return () => window.clearTimeout(t);
  }, [thresholdDb, minSilenceSec, onError]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const apply = async () => {
    setBusy(true);
    const r = await api.suggestSplits({ thresholdDb, minSilenceSec });
    setBusy(false);
    if (r.ok) onApplied(r.state);
    else onError(r.error);
  };

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
      <div className="w-[480px] rounded-lg bg-raised p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()} data-testid="suggest-dialog">
        <div className="mb-1 text-base text-gray-100">Suggest splits</div>
        <div className="mb-4 text-xs text-gray-500">
          Finds quiet gaps between songs and puts a dashed suggestion in each. Accept with A, reject with R, or drag one to where it should be.
        </div>

        <label className="mb-3 block text-sm">
          <div className="mb-1 flex justify-between text-gray-300">
            <span>Quieter than</span>
            <span className="tabular">{thresholdDb} dB</span>
          </div>
          <input
            type="range"
            min={-70}
            max={-15}
            step={1}
            value={thresholdDb}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="w-full accent-accent-500"
            data-testid="suggest-threshold"
          />
          <div className="text-xs text-gray-500">Live recordings with crowd noise often need −30 dB or higher.</div>
        </label>

        <label className="mb-4 block text-sm">
          <div className="mb-1 flex justify-between text-gray-300">
            <span>For at least</span>
            <span className="tabular">{minSilenceSec.toFixed(1)} s</span>
          </div>
          <input
            type="range"
            min={0.3}
            max={6}
            step={0.1}
            value={minSilenceSec}
            onChange={(e) => setMinSilence(Number(e.target.value))}
            className="w-full accent-accent-500"
          />
        </label>

        <div className="mb-4 min-h-[44px] rounded bg-black/20 p-2 text-sm" data-testid="suggest-preview">
          {analysing !== null ? (
            <div>
              <div className="mb-1 text-gray-400">Analysing the recording (only the first time)…</div>
              <div className="h-1.5 overflow-hidden rounded bg-white/10">
                <div className="h-full bg-accent-500" style={{ width: `${Math.round(analysing * 100)}%` }} />
              </div>
            </div>
          ) : preview === null ? (
            <span className="text-gray-500">Analysing…</span>
          ) : preview.length === 0 ? (
            <span className="text-amber-200">No gaps found. Try a higher threshold or a shorter length.</span>
          ) : (
            <span className="text-gray-200">
              {preview.length} gap{preview.length === 1 ? '' : 's'} found
              <span className="text-gray-500">
                {' '}
                ·{' '}
                {preview
                  .slice(0, 6)
                  .map((s) => formatSample(s.sample, sampleRate).replace(/\.\d+$/, ''))
                  .join(', ')}
                {preview.length > 6 ? ', …' : ''}
              </span>
            </span>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <button className="rounded bg-white/5 px-3 py-1.5 text-sm hover:bg-white/10" onClick={onClose}>
            Cancel
          </button>
          <button
            data-testid="suggest-apply"
            disabled={busy || !preview?.length}
            className="rounded bg-accent-600 px-4 py-1.5 text-sm text-white hover:bg-accent-500 disabled:opacity-40"
            onClick={() => void apply()}
          >
            Show {preview?.length ?? ''} suggestions
          </button>
        </div>
      </div>
    </div>
  );
}
