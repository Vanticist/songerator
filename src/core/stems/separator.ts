/**
 * A stem separator: given a stereo piece of exactly `segment` samples at `sampleRate`, returns
 * every stem for it. `separateTrack` depends only on this, so the model can be replaced (or
 * faked in tests).
 */
import type { StemName } from './types.js';

export interface StemSeparator {
  readonly sampleRate: number;
  /** Samples per piece the model takes. */
  readonly segment: number;
  /** The order of the stems in `separate`'s result. */
  readonly stems: readonly StemName[];
  /**
   * `mix` is planar stereo: [left × segment, right × segment]. The result is planar too:
   * stems.length × 2 × segment, in `stems` order.
   */
  separate(mix: Float32Array): Promise<Float32Array>;
  dispose(): Promise<void>;
}
