/**
 * Jam mode analysis (beats, bars and chords) of the recording, piece by piece: each track,
 * split further when longer than 10 minutes. Pieces are saved to cache/jam.json as they
 * finish, so a stopped run resumes, and pieces whose track boundaries did not change are kept
 * when markers move elsewhere.
 */
import { readFile, rename, writeFile } from 'node:fs/promises';
import type { WavInfo } from '../wav.js';
import type { BeatTracker, ChordRecognizer } from './engines.js';
import { readInstruments22k, readMono22k } from './pcm.js';
import type { JamAnalysis, JamPiece } from './types.js';

export const MAX_PIECE_SEC = 600;

export interface Range {
  start: number;
  end: number;
  /** The song's stems file, when separated: chords are then found from its instruments. */
  stems?: { path: string; /** Seconds from the stems file's start to the piece's. */ offset: number };
}

const ms = (x: number) => Math.round(x * 1000) / 1000;
const same = (a: Range, b: Range) => Math.abs(a.start - b.start) < 0.002 && Math.abs(a.end - b.end) < 0.002;

/** Track ranges (seconds) → pieces of at most `maxSec`, split into equal parts. */
export function planPieces(tracks: readonly Range[], maxSec = MAX_PIECE_SEC): Range[] {
  return tracks.flatMap((t) => {
    const n = Math.max(1, Math.ceil((t.end - t.start) / maxSec));
    const len = (t.end - t.start) / n;
    return Array.from({ length: n }, (_, i) => ({ start: ms(t.start + i * len), end: ms(i === n - 1 ? t.end : t.start + (i + 1) * len) }));
  });
}

export async function readJam(path: string, sha256?: string): Promise<JamAnalysis | null> {
  try {
    const j = JSON.parse(await readFile(path, 'utf8')) as JamAnalysis;
    return j.version === 1 && (!sha256 || j.sha256 === sha256) ? j : null;
  } catch {
    return null;
  }
}

/** Whether a finished piece already is what `r` asks for (chords from the instruments when separated). */
const doneFor = (p: JamPiece, r: Range) => same(p, r) && (!r.stems || p.chordSource === 'instruments');

/** Keep a "this is 1" set while an analysis was running (the file is the truth for it). */
async function withAnchorsFromDisk(path: string, j: JamAnalysis): Promise<JamAnalysis> {
  const disk = await readJam(path, j.sha256);
  for (const d of disk?.pieces ?? []) {
    const p = j.pieces.find((x) => same(x, d));
    if (p && d.downbeatAnchor !== undefined && p.downbeatAnchor === undefined) p.downbeatAnchor = d.downbeatAnchor;
  }
  return j;
}

export async function writeJam(path: string, j: JamAnalysis): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(j), 'utf8');
  await rename(`${path}.tmp`, path);
}

export interface JamEngines {
  beats: BeatTracker;
  chords: ChordRecognizer;
}

export const engineId = (e: JamEngines) => `${e.beats.id}+${e.chords.id}`;

/** Analyse one piece: times come back relative to the piece and are made absolute here. */
export async function analysePiece(wav: WavInfo, range: Range, engines: JamEngines): Promise<JamPiece> {
  const pcm = await readMono22k(wav, range.start, range.end - range.start);
  // Beats from the whole mix (the drums help); chords from the instruments when separated,
  // so the voice and drums do not blur them (milestone 16).
  const { beats, downbeats } = await engines.beats.track(pcm);
  const chordPcm = range.stems ? await readInstruments22k(range.stems.path, range.stems.offset, range.end - range.start) : pcm;
  const { chords, tuning } = await engines.chords.recognise(chordPcm);
  const end = range.end - range.start;
  return {
    start: range.start,
    end: range.end,
    beats: beats.filter((b) => b < end).map((b) => ms(range.start + b)),
    downbeats: downbeats.filter((b) => b < end).map((b) => ms(range.start + b)),
    chords: chords.filter(([s]) => s < end).map(([s, e, chord]) => ({ start: ms(range.start + s), end: ms(range.start + Math.min(e, end)), chord })),
    tuning,
    chordSource: range.stems ? 'instruments' : 'mix',
  };
}

/**
 * Analyse `wanted` pieces that are not done yet, in order, saving after each. Finished pieces
 * stay as long as they are still in `valid` (every track's pieces); ones whose track
 * boundaries moved are dropped.
 */
export async function analyseJam(
  wav: WavInfo,
  sha256: string,
  cachePath: string,
  wanted: readonly Range[],
  engines: JamEngines,
  opts: { valid?: readonly Range[]; onProgress?: (fraction: number, j: JamAnalysis) => void; signal?: AbortSignal } = {},
): Promise<JamAnalysis> {
  const engine = engineId(engines);
  const valid = opts.valid ?? wanted;
  const prev = await readJam(cachePath, sha256);
  const kept = prev && prev.engine === engine ? prev.pieces.filter((p) => valid.some((r) => same(p, r))) : [];
  const j: JamAnalysis = { version: 1, sha256, engine, pieces: kept };
  const total = wanted.reduce((n, r) => n + (r.end - r.start), 0) || 1;
  const done = () => j.pieces.filter((p) => wanted.some((r) => doneFor(p, r))).reduce((n, p) => n + (p.end - p.start), 0) / total;
  opts.onProgress?.(done(), j);
  for (const r of wanted) {
    if (j.pieces.some((p) => doneFor(p, r))) continue;
    if (opts.signal?.aborted) throw new Error('Cancelled');
    const piece = await analysePiece(wav, r, engines);
    // Redoing a piece (now from its instruments) keeps the user's "this is 1".
    const old = j.pieces.find((p) => same(p, r));
    if (old?.downbeatAnchor !== undefined) piece.downbeatAnchor = old.downbeatAnchor;
    j.pieces = j.pieces.filter((p) => !same(p, r));
    j.pieces.push(piece);
    j.pieces.sort((a, b) => a.start - b.start);
    await writeJam(cachePath, await withAnchorsFromDisk(cachePath, j));
    opts.onProgress?.(done(), j);
  }
  if (!prev || kept.length !== prev.pieces.length || prev.engine !== engine) await writeJam(cachePath, await withAnchorsFromDisk(cachePath, j));
  return j;
}

/**
 * "This is 1" (milestone 16): the beat nearest `t` becomes a downbeat of its piece, and its bars
 * are counted from there. `null` clears it. Returns the analysis, or null if no piece has `t`.
 */
export async function setDownbeat(path: string, sha256: string, t: number | null, at: number): Promise<JamAnalysis | null> {
  const j = await readJam(path, sha256);
  const piece = j?.pieces.find((p) => at >= p.start && at < p.end);
  if (!j || !piece || !piece.beats.length) return null;
  if (t === null) delete piece.downbeatAnchor;
  else piece.downbeatAnchor = piece.beats.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
  await writeJam(path, j);
  return j;
}
