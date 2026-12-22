/**
 * Recognise songs from their lyrics (milestone 7): for each track, search LRCLIB (a free lyrics
 * database, lrclib.net) for the phrases sung most often, which are usually the title, then
 * download the lyrics of every hit and keep the song whose lyrics best match what was heard.
 *
 * LRCLIB searches titles and artists, not lyric text, so phrases find candidates and the lyrics
 * comparison decides. Between versions of the same song (a cover and the original), the album
 * artist wins, then the artist matched most often elsewhere in the show.
 *
 * Only runs when the user asks; it sends the repeated phrases and the album artist, nothing else.
 * No Node imports: fetch is passed in.
 */
import type { TranscriptSegment } from './lyrics.js';

import { ThrottledJson } from './net.js';

export const LRCLIB = 'https://lrclib.net/api/search';

export interface SongMatch {
  title: string;
  artist: string;
  album?: string;
  /** 0–1: how much of what was heard appears in the song's lyrics. */
  score: number;
}

export interface TrackIdentification {
  /** Index into the tracks passed in. */
  track: number;
  /** The pick, or null when nothing matched well enough. */
  match: SongMatch | null;
  /** Other songs that matched, best first (for the user to choose instead). */
  alternatives: SongMatch[];
  /** The phrases searched for. */
  searched: string[];
}

export interface IdentifyOptions {
  albumArtist?: string;
  fetchImpl?: typeof fetch;
  userAgent?: string;
  /** Below this a match is not accepted. */
  minScore?: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  /** Search URL (default LRCLIB; tests point it at a local fake). */
  endpoint?: string;
  /** Pause between requests, to be polite to the free service (default 300 ms). */
  spacingMs?: number;
}

interface LrclibHit {
  trackName: string;
  artistName: string;
  albumName?: string | null;
  plainLyrics?: string | null;
  instrumental?: boolean;
}

// ---- text -----------------------------------------------------------------------------

const STOP = new Set(
  (
    'a an and are as at be but by do for from have he her him his i if in into is it its just me my no not of oh on or ' +
    'our she so that the their them then there they this to up was we were what when where who will with yeah you your ' +
    "i'm it's don't can't you're we're la na da ooh ah hey uh"
  ).split(' '),
);

export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

const bigrams = (ws: string[]) => ws.slice(1).map((w, i) => `${ws[i]} ${w}`);

/**
 * How well heard words fit a song's lyrics, 0–1: the share of the heard content words, and of
 * heard word pairs, that occur in the lyrics. Pairs keep common words from matching any song.
 */
export function lyricsScore(heard: string[], lyrics: string): number {
  const lw = words(lyrics);
  if (!lw.length) return 0;
  const lset = new Set(lw);
  const lpairs = new Set(bigrams(lw));
  const content = [...new Set(heard.filter((w) => w.length > 2 && !STOP.has(w)))];
  const pairs = [...new Set(bigrams(heard))];
  if (content.length < 3 || pairs.length < 3) return 0;
  const w = content.filter((x) => lset.has(x)).length / content.length;
  const p = pairs.filter((x) => lpairs.has(x)).length / pairs.length;
  return Math.round((0.4 * w + 0.6 * p) * 1000) / 1000;
}

/**
 * Phrases to search for: word runs (1–4 words) that repeat across the heard lines, longest
 * and most repeated first; single words only when they are long and not common.
 */
export function searchPhrases(lines: string[], max = 4, minCount = 2): string[] {
  const count = new Map<string, number>();
  for (const line of lines) {
    const ws = words(line);
    const seen = new Set<string>();
    for (let n = 1; n <= 4; n++) {
      for (let i = 0; i + n <= ws.length; i++) {
        const g = ws.slice(i, i + n);
        // A title-like phrase starts and ends on a meaningful word ("hold on tight", "over the river").
        if (STOP.has(g[0]!) || STOP.has(g[n - 1]!) || g.some((w) => w.length < 2 && w !== 'i' && w !== 'a')) continue;
        if (n === 1 && g[0]!.length < 5) continue;
        const k = g.join(' ');
        if (!seen.has(k)) {
          seen.add(k);
          count.set(k, (count.get(k) ?? 0) + 1);
        }
      }
    }
  }
  const ranked = [...count.entries()]
    .filter(([k, c]) => c >= minCount && (c >= 2 || k.includes(' ')))
    .sort((a, b) => b[1] * (1 + b[0].split(' ').length * 0.5) - a[1] * (1 + a[0].split(' ').length * 0.5));
  const out: string[] = [];
  for (const [k] of ranked) {
    // Skip a phrase that only repeats one already chosen.
    if (out.some((o) => o.includes(k) || k.includes(o))) continue;
    out.push(k);
    if (out.length >= max) break;
  }
  return out;
}

const JUNK = /\s*[([][^)\]]*(official|video|audio|lyrics?|remaster|visuali[sz]er|hd|hq|explicit|live)[^)\]]*[)\]]\s*/gi;

/**
 * "Artist - Title [Official Video]" → "Title"; "Title - Title" → "Title"; a bracketed note
 * naming someone else ("[Paper Saints]") is dropped too.
 */
export function cleanTitle(trackName: string, artist: string): string {
  let t = trackName.replace(JUNK, ' ').trim();
  // "Artist - Title", "Title - Title", repeated; then "Title - Remastered 2006" etc.
  for (let dash = t.match(/^(.+?)\s+[-–]\s+(.+)$/); dash; dash = t.match(/^(.+?)\s+[-–]\s+(.+)$/)) {
    const [a, b] = [words(dash[1]!).join(' '), words(dash[2]!).join(' ')];
    if (a === words(artist).join(' ') || a === b) t = dash[2]!;
    else break;
  }
  t = t.replace(/\s+[-–]\s+[^-–]*\b(remaster(ed)?|live|version|mix|edit|mono|stereo|demo)\b[^-–]*$/i, '');
  t = t.replace(/\s*\[[^\]]*\]\s*/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

/** For grouping versions: the title without any brackets, as words. */
/** A title reduced to its words, without anything in brackets: for comparing titles. */
export const titleKey = (t: string) => words(t.replace(/\s*[([][^)\]]*[)\]]/g, ' ')).join(' ');

const sameArtist = (a: string, b: string) => {
  const x = words(a).join(' ');
  const y = words(b).join(' ');
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
};

// ---- searching ------------------------------------------------------------------------

/** lrclib.net search, through the shared throttled client. */
class Searcher {
  private readonly http: ThrottledJson;
  constructor(private o: IdentifyOptions) {
    this.http = new ThrottledJson({
      service: 'The lyrics search (lrclib.net)',
      spacingMs: o.spacingMs ?? 300,
      userAgent: o.userAgent ?? 'Songerator',
      fetchImpl: o.fetchImpl,
      signal: o.signal,
    });
  }

  async search(q: string): Promise<LrclibHit[]> {
    const hits = await this.http.get<LrclibHit[]>(`${this.o.endpoint ?? LRCLIB}?q=${encodeURIComponent(q)}`);
    return hits.filter((h) => !h.instrumental && h.plainLyrics);
  }
}

/** All songs whose lyrics match a track, best first, one entry per title + artist. */
async function candidates(heard: string[], phrases: string[], o: IdentifyOptions, s: Searcher): Promise<SongMatch[]> {
  const queries = o.albumArtist ? [...phrases.map((p) => `${o.albumArtist} ${p}`), ...phrases.slice(0, 2)] : phrases;
  const best = new Map<string, SongMatch>();
  for (const q of queries) {
    if (o.signal?.aborted) throw new Error('Cancelled');
    for (const h of await s.search(q)) {
      const title = cleanTitle(h.trackName, h.artistName);
      const key = `${titleKey(title)}|${words(h.artistName).join(' ')}`;
      const score = lyricsScore(heard, h.plainLyrics!);
      const prev = best.get(key);
      // Same score: keep the plainer title ("Hold On Tight" over "Hold On Tight (Single Mix)").
      if (!prev || score > prev.score || (score === prev.score && title.length < prev.title.length))
        best.set(key, { title, artist: h.artistName, ...(h.albumName ? { album: h.albumName } : {}), score });
    }
    // With the album artist, a strong match ends the search early.
    if ([...best.values()].some((m) => m.score >= 0.6 && (!o.albumArtist || sameArtist(m.artist, o.albumArtist)))) break;
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/**
 * Identify tracks from what was heard in each. `tracks[i]` is the transcript lines of track i
 * (pass [] to skip a track).
 */
export async function identifySongs(tracks: TranscriptSegment[][], o: IdentifyOptions = {}): Promise<TrackIdentification[]> {
  const minScore = o.minScore ?? 0.35;
  const found: { track: number; searched: string[]; cands: SongMatch[] }[] = [];
  const searcher = new Searcher(o);
  let done = 0;
  const work = tracks.map((lines, track) => ({ lines, track })).filter((t) => t.lines.length);
  for (const { lines, track } of work) {
    const heard = words(lines.map((l) => l.text).join(' '));
    const texts = lines.map((l) => l.text);
    const searched = searchPhrases(texts);
    let cands = searched.length ? await candidates(heard, searched, o, searcher) : [];
    // Nothing yet: the title may be sung only once, so try other phrases too.
    if (!cands.some((c) => c.score >= minScore)) {
      const more = searchPhrases(texts, 10, 1)
        .filter((p) => !searched.includes(p))
        .slice(0, 6);
      if (more.length) {
        searched.push(...more);
        cands = [...cands, ...(await candidates(heard, more, { ...o, albumArtist: o.albumArtist }, searcher))].sort((a, b) => b.score - a.score);
      }
    }
    found.push({ track, searched, cands });
    o.onProgress?.(++done, work.length);
  }

  // The show's main artist: the album artist, else whoever tops the most tracks.
  const tally = new Map<string, number>();
  for (const f of found) {
    const top = f.cands[0];
    if (top && top.score >= minScore) tally.set(top.artist, (tally.get(top.artist) ?? 0) + 1);
  }
  const common = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  const mainArtist = o.albumArtist || (common && common[1] >= 2 ? common[0] : '');

  return found.map(({ track, searched, cands }) => {
    const good = cands.filter((c) => c.score >= minScore);
    // Versions within a whisker of the best are the same song: prefer the show's artist.
    const near = good.filter((c) => c.score >= (good[0]?.score ?? 0) - 0.1);
    const pick = (mainArtist && near.find((c) => sameArtist(c.artist, mainArtist))) || good[0] || null;
    // Alternatives: other songs (not other spellings of the pick's title).
    const seen = new Set([titleKey(pick?.title ?? '')]);
    const alternatives = good.filter((c) => {
      const k = titleKey(c.title);
      return !seen.has(k) && seen.add(k);
    });
    return { track, match: pick, alternatives: alternatives.slice(0, 4), searched };
  });
}
