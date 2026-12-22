/** Tempo, time signature and bar positions from beats and downbeats. No Node imports (the UI uses it). */

export interface Meter {
  /** Beats per minute (median beat spacing), or null with too few beats. */
  bpm: number | null;
  /** Most common number of beats between downbeats (e.g. 4 for 4/4, 3 for 3/4), or null. */
  beatsPerBar: number | null;
}

export function meter(beats: readonly number[], downbeats: readonly number[]): Meter {
  const gaps = beats.slice(1).map((b, i) => b - beats[i]!);
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted.length ? sorted[sorted.length >> 1]! : 0;
  const bpm = median > 0 && gaps.length >= 4 ? Math.round((60 / median) * 10) / 10 : null;
  const counts = new Map<number, number>();
  for (let i = 1; i < downbeats.length; i++) {
    const n = beats.filter((b) => b >= downbeats[i - 1]! - 1e-6 && b < downbeats[i]! - 1e-6).length;
    if (n >= 2 && n <= 12) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const beatsPerBar = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
  return { bpm, beatsPerBar };
}

/** Index of the last beat at or before t, or −1. */
export function beatIndexAt(beats: readonly number[], t: number): number {
  let lo = 0;
  let hi = beats.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid]! <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/**
 * Where each beat falls in its bar, counted from 1 (1 = downbeat). Beats before the first
 * downbeat count back from it using the usual bar length.
 */
export function beatNumbers(beats: readonly number[], downbeats: readonly number[], beatsPerBar: number | null): number[] {
  const down = new Set(downbeats);
  const out = new Array<number>(beats.length).fill(0);
  let n = 0;
  let seen = false;
  beats.forEach((b, i) => {
    if (down.has(b)) {
      n = 1;
      seen = true;
    } else if (seen) n++;
    out[i] = seen ? n : 0;
  });
  const first = out.findIndex((x) => x === 1);
  if (first > 0 && beatsPerBar) for (let i = first - 1; i >= 0; i--) out[i] = ((((out[i + 1]! - 2) % beatsPerBar) + beatsPerBar) % beatsPerBar) + 1;
  return out;
}
