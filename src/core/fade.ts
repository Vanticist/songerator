/**
 * Edge fades (NFR-03): linear, only at the album start, the album end, and on both
 * sides of an excluded segment. Internal boundaries are never touched.
 */
import type { PlannedTrack } from './exportPlan.js';
import { getSample, setSample, type WavInfo } from './wav.js';

/** Gain for a frame of a track, or 1 if the frame is outside every fade. */
export function fadeGain(frame: number, track: Pick<PlannedTrack, 'start' | 'end' | 'fadeIn' | 'fadeOut'>, fadeSamples: number): number {
  let gain = 1;
  if (track.fadeIn && frame < track.start + fadeSamples) gain *= (frame - track.start) / fadeSamples;
  if (track.fadeOut && frame >= track.end - fadeSamples) gain *= (track.end - 1 - frame) / fadeSamples;
  return gain;
}

/**
 * Apply the track's fades, in place, to a chunk of interleaved PCM whose first frame is
 * `firstFrame` in the cache. Chunks that do not touch a fade are left byte-identical.
 */
export function applyFades(
  data: Buffer,
  firstFrame: number,
  track: Pick<PlannedTrack, 'start' | 'end' | 'fadeIn' | 'fadeOut'>,
  fadeSamples: number,
  wav: Pick<WavInfo, 'channels' | 'bytesPerSample' | 'blockAlign'>,
): void {
  if (fadeSamples <= 0) return;
  const frames = data.length / wav.blockAlign;
  const ranges: Array<[number, number]> = [];
  if (track.fadeIn) ranges.push([track.start, track.start + fadeSamples]);
  if (track.fadeOut) ranges.push([track.end - fadeSamples, track.end]);
  for (const [a, b] of ranges) {
    const from = Math.max(a, firstFrame);
    const to = Math.min(b, firstFrame + frames);
    for (let f = from; f < to; f++) {
      const gain = fadeGain(f, track, fadeSamples);
      const local = f - firstFrame;
      for (let ch = 0; ch < wav.channels; ch++) {
        const v = getSample(data, local, ch, wav.channels, wav.bytesPerSample);
        setSample(data, local, ch, wav.channels, wav.bytesPerSample, Math.round(v * gain));
      }
    }
  }
}
