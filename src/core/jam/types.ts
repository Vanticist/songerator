/** Jam mode's analysis of a recording, as stored in cache/jam.json. No Node imports (the UI uses it). */

export interface ChordSpan {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  /** As the model names it: "C:maj", "A:min7", "G:maj/3", or "N" for no chord. */
  chord: string;
}

/** One analysed stretch of the recording: a track, or part of a long one. */
export interface JamPiece {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  beats: number[];
  downbeats: number[];
  chords: ChordSpan[];
  /** Offset from A = 440 Hz in thirds of a semitone (−0.5 … 0.5). */
  tuning: number;
  /**
   * Where the user said "this is 1" (seconds, a beat time), milestone 16: bars are counted
   * from this beat with the detected bar length instead of the model's downbeats, which stay
   * as they were (so the correction can be undone).
   */
  downbeatAnchor?: number;
  /** What the chords were found from: the whole mix, or the instruments without vocals and drums. */
  chordSource?: 'mix' | 'instruments';
}

export interface JamAnalysis {
  version: 1;
  sha256: string;
  /** The beat and chord models used; a different engine means the pieces are redone. */
  engine: string;
  pieces: JamPiece[];
}

export interface JamStatus {
  running: boolean;
  fraction: number;
  /** What is happening now, for the progress line. */
  stage?: string;
  error?: string;
  done?: boolean;
}
