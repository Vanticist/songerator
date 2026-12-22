/** Jumping between splits (edit points), as ↑/↓ and the toolbar's skip buttons do. */
import type { Marker } from '../../../shared/api';

/** The split before or after `position` (the end of the recording counts as one), or null. */
export function jumpTarget(markers: Marker[], position: number, total: number, dir: -1 | 1, sampleRate: number): number | null {
  const starts = [...markers.map((m) => m.sample), total];
  // Going back from just after a split goes to the one before it, as in a video editor.
  const to = dir < 0 ? [...starts].reverse().find((x) => x < position - 0.05 * sampleRate) : starts.find((x) => x > position + 1);
  return to === undefined ? null : Math.min(to, total);
}
