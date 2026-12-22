/**
 * The Jam player's grid: bars of beats with the chord on each beat, for one track. Pure and
 * Node-free (the UI uses it).
 */
import { chordAt } from './chords.js';
import { beatNumbers, meter, type Meter } from './meter.js';
import type { ChordSpan, JamAnalysis, JamPiece } from './types.js';

export interface Timeline {
  beats: number[];
  downbeats: number[];
  chords: ChordSpan[];
}

/** All pieces as one timeline (pieces do not overlap). */
export function mergePieces(j: JamAnalysis | null): Timeline {
  const pieces = [...(j?.pieces ?? [])].sort((a, b) => a.start - b.start);
  return {
    beats: pieces.flatMap((p) => p.beats),
    downbeats: pieces.flatMap((p) => anchoredDownbeats(p)),
    chords: pieces.flatMap((p) => p.chords),
  };
}

export interface GridCell {
  /** Seconds. */
  time: number;
  end: number;
  /** Position in the bar from 1 (0 = unknown). */
  beat: number;
  /** Model label of the chord on this beat ("N" for none). */
  chord: string;
  /** True where the chord changes (the cell shows its name). */
  change: boolean;
}

export interface Grid {
  bars: GridCell[][];
  meter: Meter;
}

/** The grid for [start, end) seconds. */
export function buildGrid(t: Timeline, start: number, end: number): Grid {
  const beats = t.beats.filter((b) => b >= start && b < end);
  const downbeats = t.downbeats.filter((b) => b >= start && b < end);
  const m = meter(beats, downbeats);
  const numbers = beatNumbers(beats, downbeats, m.beatsPerBar);
  const bars: GridCell[][] = [];
  let prev = '';
  beats.forEach((b, i) => {
    const next = beats[i + 1] ?? Math.min(end, b + (beats.length > 1 ? b - beats[i - 1]! : 0.5));
    // The chord in the middle of the beat: a change just after the beat still counts for it.
    const chord = chordAt(t.chords, (b + next) / 2)?.chord ?? 'N';
    const cell: GridCell = { time: b, end: next, beat: numbers[i]!, chord, change: chord !== prev };
    prev = chord;
    if (!bars.length || cell.beat === 1) bars.push([]);
    bars[bars.length - 1]!.push(cell);
  });
  return { bars, meter: m };
}

/**
 * A piece's downbeats: the model's, or, after "this is 1", every bar-length'th beat counted
 * from the user's beat (both ways), with the bar length the model found (4 if unknown).
 */
export function anchoredDownbeats(p: JamPiece): number[] {
  if (p.downbeatAnchor === undefined) return p.downbeats;
  const at = p.beats.findIndex((b) => Math.abs(b - p.downbeatAnchor!) < 1e-4);
  if (at < 0) return p.downbeats;
  const n = meter(p.beats, p.downbeats).beatsPerBar ?? 4;
  return p.beats.filter((_, i) => (((i - at) % n) + n) % n === 0);
}
