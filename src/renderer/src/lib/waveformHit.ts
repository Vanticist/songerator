/** What is under the pointer on the waveform: pure functions of the view and an x position. */
import type { Marker } from '../../../shared/api';
import type { Suggestion } from '../../../core/model';
import type { View } from './view';

/** How close (in pixels) the pointer must be to grab a marker or suggestion. */
export const HIT_PX = 6;

const xOf = (view: View, sample: number) => (sample - view.start) / view.spp;

export function sampleAtX(view: View, x: number, totalSamples: number): number {
  return Math.max(0, Math.min(totalSamples - 1, Math.round(view.start + x * view.spp)));
}

/** The marker nearest x within HIT_PX; on a tie, the selected one. */
export function markerAtX(view: View, x: number, markers: Marker[], selectedId: string | null): Marker | null {
  let best: Marker | null = null;
  let bestD = HIT_PX + 1;
  for (const m of markers) {
    const d = Math.abs(xOf(view, m.sample) - x);
    if (d < bestD || (d === bestD && m.id === selectedId)) {
      best = m;
      bestD = d;
    }
  }
  return bestD <= HIT_PX ? best : null;
}

/** The sample of the suggestion nearest x within HIT_PX. */
export function suggestionAtX(view: View, x: number, suggestions: Suggestion[]): number | null {
  let best: number | null = null;
  let bestD = HIT_PX + 1;
  for (const s of suggestions) {
    const d = Math.abs(xOf(view, s.sample) - x);
    if (d < bestD) {
      best = s.sample;
      bestD = d;
    }
  }
  return bestD <= HIT_PX ? best : null;
}
