/**
 * Matching a concert recording's tracks to the show's setlist, in order. Each track gets
 * evidence for each song (its title, or the song's name sung in its lyrics); an order-keeping
 * alignment then places every track, so tracks with no evidence of their own are filled in
 * from their neighbours ("song 7 is between songs 6 and 8"). Pure and Node-free.
 */
import { titleKey, words } from '../identify.js';
import type { SetlistMatch, SetlistSong } from './types.js';

export interface AlignTrack {
  id: string;
  title: string;
  /** Talk, tuning and other non-songs: never given a song. */
  excluded: boolean;
  /** What was sung in the track (transcript text), if there is a transcript. */
  lyrics?: string;
}

/** "Can't" and "Cant" are the same word here (titles and transcripts spell it both ways). */
const key = (t: string) => titleKey(t.replace(/['’`]/g, ''));

/** 0–1: how alike two titles are (1 = same words, ignoring brackets and punctuation). */
export function titleSimilarity(a: string, b: string): number {
  const ka = key(a);
  const kb = key(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const wa = new Set(ka.split(' '));
  const wb = new Set(kb.split(' '));
  const common = [...wa].filter((w) => wb.has(w)).length;
  return common / Math.max(wa.size, wb.size);
}

/** 0.7 when the song's name is sung in the lyrics (as consecutive words), else 0. */
export function lyricsMention(lyrics: string | undefined, song: string): number {
  if (!lyrics) return 0;
  const name = key(song);
  if (!name) return 0;
  const n = name.split(' ');
  // A one-word title must be distinctive enough to count ("Love" is not).
  if (n.length === 1 && n[0]!.length < 5) return 0;
  return ` ${words(lyrics.replace(/['’`]/g, '')).join(' ')} `.includes(` ${name} `) ? 0.7 : 0;
}

const EVIDENCE = 0.5;
const ORDER_PRIOR = 0.15;
const CONFLICT = -1;
const SKIP_TRACK = -0.05;
const SKIP_SONG = -0.02;

/** One proposal per track, in track order. */
export function alignToSetlist(tracks: readonly AlignTrack[], songs: readonly SetlistSong[]): SetlistMatch[] {
  const songTracks = tracks.filter((t) => !t.excluded);
  const n = songTracks.length;
  const m = songs.length;
  // evidence[i][j]: 0–1, and its basis
  const ev = songTracks.map((t) =>
    songs.map((s) => {
      const byTitle = t.title.trim() ? titleSimilarity(t.title, s.name) : 0;
      const byLyrics = lyricsMention(t.lyrics, s.name);
      return byTitle >= byLyrics ? { score: byTitle, basis: 'title' as const } : { score: byLyrics, basis: 'lyrics' as const };
    }),
  );
  const strongest = ev.map((row) => Math.max(0, ...row.map((e) => e.score)));
  const match = (i: number, j: number) => {
    const e = ev[i]![j]!.score;
    if (e >= EVIDENCE) return 1 + e;
    // A track that clearly is another song must not be forced onto this one.
    return strongest[i]! >= 0.8 ? CONFLICT : ORDER_PRIOR;
  };
  // Needleman–Wunsch: score[i][j] = best alignment of the first i tracks with the first j songs.
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 1 diag, 2 skip track, 3 skip song
  for (let i = 1; i <= n; i++) {
    score[i]![0] = score[i - 1]![0]! + SKIP_TRACK;
    move[i]![0] = 2;
  }
  for (let j = 1; j <= m; j++) {
    score[0]![j] = score[0]![j - 1]! + SKIP_SONG;
    move[0]![j] = 3;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const d = score[i - 1]![j - 1]! + match(i - 1, j - 1);
      const t = score[i - 1]![j]! + SKIP_TRACK;
      const s = score[i]![j - 1]! + SKIP_SONG;
      const best = Math.max(d, t, s);
      score[i]![j] = best;
      move[i]![j] = best === d ? 1 : best === t ? 2 : 3;
    }
  }
  const assigned = new Map<string, number>();
  for (let i = n, j = m; i > 0 || j > 0;) {
    const mv = move[i]![j];
    if (mv === 1) {
      if (match(i - 1, j - 1) > 0) assigned.set(songTracks[i - 1]!.id, j - 1);
      i--;
      j--;
    } else if (mv === 2) i--;
    else j--;
  }
  return tracks.map((t) => {
    const j = assigned.get(t.id);
    if (j === undefined) return { trackId: t.id, song: null, title: null, basis: null, score: 0 };
    const e = ev[songTracks.indexOf(t)]![j]!;
    const real = e.score >= EVIDENCE;
    return { trackId: t.id, song: j, title: songs[j]!.name, basis: real ? e.basis : 'order', score: real ? e.score : 0 };
  });
}
