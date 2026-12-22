/**
 * Multi-resolution peaks: level 0 is the 256-frame min/max from the main process,
 * each further level merges 4 blocks. Picking the right level keeps drawing a column
 * O(1) at any zoom.
 */
import type { PeaksPayload } from '../../../shared/api';

export interface Level {
  blockSize: number;
  /** Interleaved min, max. */
  data: Int16Array;
}

export interface Pyramid {
  totalSamples: number;
  sampleRate: number;
  levels: Level[];
}

export function buildPyramid(p: PeaksPayload): Pyramid {
  const levels: Level[] = [{ blockSize: p.blockSize, data: p.data }];
  let cur = levels[0]!;
  while (cur.data.length / 2 > 1024) {
    const n = Math.ceil(cur.data.length / 2 / 4);
    const next = new Int16Array(n * 2);
    const src = cur.data;
    const srcBlocks = src.length / 2;
    for (let i = 0; i < n; i++) {
      let min = 32767;
      let max = -32768;
      for (let j = i * 4; j < Math.min(srcBlocks, i * 4 + 4); j++) {
        if (src[j * 2]! < min) min = src[j * 2]!;
        if (src[j * 2 + 1]! > max) max = src[j * 2 + 1]!;
      }
      next[i * 2] = min;
      next[i * 2 + 1] = max;
    }
    cur = { blockSize: cur.blockSize * 4, data: next };
    levels.push(cur);
  }
  return { totalSamples: p.totalSamples, sampleRate: p.sampleRate, levels };
}

/** The coarsest level whose blocks are no wider than `samplesPerPixel`. */
export function levelFor(pyr: Pyramid, samplesPerPixel: number): Level {
  let best = pyr.levels[0]!;
  for (const l of pyr.levels) if (l.blockSize <= samplesPerPixel) best = l;
  return best;
}

/** Min/max (16-bit range) over samples [from, to). Returns null when the range is empty. */
export function minMax(level: Level, from: number, to: number): [number, number] | null {
  const b0 = Math.max(0, Math.floor(from / level.blockSize));
  const b1 = Math.min(level.data.length / 2, Math.ceil(to / level.blockSize));
  if (b1 <= b0) return null;
  let min = 32767;
  let max = -32768;
  const d = level.data;
  for (let b = b0; b < b1; b++) {
    if (d[b * 2]! < min) min = d[b * 2]!;
    if (d[b * 2 + 1]! > max) max = d[b * 2 + 1]!;
  }
  return [min, max];
}
