/**
 * What Jam mode needs from a beat tracker and a chord recogniser. The analysis depends on
 * these interfaces only, so a model can be swapped (or faked in tests) without touching it.
 * All times are seconds from the start of the audio handed in (mono, 22050 Hz).
 */
export const JAM_SAMPLE_RATE = 22050;

export interface BeatResult {
  beats: number[];
  /** The first beat of each bar; each is also in `beats`. */
  downbeats: number[];
}

export interface BeatTracker {
  /** Names the model, so a cached analysis made by another model is redone. */
  readonly id: string;
  track(pcm: Float32Array): Promise<BeatResult>;
  dispose(): Promise<void>;
}

export interface ChordResult {
  /** [start, end, label] with labels like "C:maj", "A:min7", "G:maj/3", "N" (no chord). */
  chords: [number, number, string][];
  /** How far the recording is from A = 440 Hz, in fractions of a third of a semitone. */
  tuning: number;
}

export interface ChordRecognizer {
  readonly id: string;
  recognise(pcm: Float32Array): Promise<ChordResult>;
  dispose(): Promise<void>;
}
