import { formatTime } from '../../../core/time';

export { formatTime };

/** Sample index → "m:ss.mmm" */
export function formatSample(sample: number, sampleRate: number): string {
  return formatTime(sample / sampleRate);
}

/** Compact ruler label for a tick at `seconds`, given the tick step. */
export function rulerLabel(seconds: number, step: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : step >= 0.001 ? 3 : 5;
  const sec = s.toFixed(decimals).padStart(decimals ? 3 + decimals : 2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export const MARKER_COLORS: Record<string, string> = {
  user: '#f59e0b',
  ai: '#22d3ee',
  import: '#a78bfa',
  detector: '#34d399',
};
