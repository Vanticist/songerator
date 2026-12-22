/**
 * Zero-crossing snap (FR-05, NFR-02).
 *
 * A zero crossing "at sample i" means every channel changes sign between
 * sample i-1 and sample i, all in the same direction. A marker on i makes the
 * new track start right after the wave passed through zero, so the track
 * played on its own does not pop. Played in order nothing changes.
 */
import { getSample, readFrames, type WavInfo } from './wav.js';

export type CrossingDirection = 'up' | 'down';

/** Direction of the sign change from a to b, or null if the sign does not change. Zero counts as positive. */
export function signChange(a: number, b: number): CrossingDirection | null {
  if (a < 0 && b >= 0) return 'up';
  if (a >= 0 && b < 0) return 'down';
  return null;
}

/** Whether every channel crosses zero, in the same direction, between frame i-1 and frame i of buf. */
export function isZeroCrossingInBuffer(buf: Buffer, i: number, channels: number, bytesPerSample: 2 | 3): boolean {
  if (i < 1) return false;
  let dir: CrossingDirection | null = null;
  for (let ch = 0; ch < channels; ch++) {
    const d = signChange(getSample(buf, i - 1, ch, channels, bytesPerSample), getSample(buf, i, ch, channels, bytesPerSample));
    if (d === null || (dir !== null && d !== dir)) return false;
    dir = d;
  }
  return true;
}

/** Whether sample index `sample` of the WAV is a zero crossing on every channel. */
export async function isZeroCrossing(wav: WavInfo, sample: number): Promise<boolean> {
  if (sample < 1 || sample >= wav.totalSamples) return false;
  const buf = await readFrames(wav, sample - 1, 2);
  return isZeroCrossingInBuffer(buf, 1, wav.channels, wav.bytesPerSample);
}

export interface SnapResult {
  sample: number;
  /** False when no zero crossing exists within the window; the marker then stays where it was placed. */
  snapped: boolean;
}

/**
 * Move `sample` to the nearest zero crossing within ±windowMs. Ties go to the earlier sample.
 * Sample 0 (album start) is never moved.
 */
export async function snapToZeroCrossing(wav: WavInfo, sample: number, windowMs = 5): Promise<SnapResult> {
  if (sample <= 0) return { sample: 0, snapped: false };
  const radius = Math.round((windowMs * wav.sampleRate) / 1000);
  const lo = Math.max(1, sample - radius);
  const hi = Math.min(wav.totalSamples - 1, sample + radius);
  if (hi < lo) return { sample, snapped: false };

  // Read one extra frame before lo so frame lo can be compared with lo-1.
  const base = lo - 1;
  const buf = await readFrames(wav, base, hi - base + 1);
  const at = (s: number) => isZeroCrossingInBuffer(buf, s - base, wav.channels, wav.bytesPerSample);

  for (let d = 0; d <= radius; d++) {
    if (sample - d >= lo && at(sample - d)) return { sample: sample - d, snapped: true };
    if (d > 0 && sample + d <= hi && at(sample + d)) return { sample: sample + d, snapped: true };
  }
  return { sample, snapped: false };
}
