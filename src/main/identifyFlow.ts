/**
 * "Identify songs online": look up each track's lyrics on lrclib.net (user-triggered; sends
 * repeated phrases from the transcript and the album artist). Returns rows to review; changes nothing.
 */
import { identifySongs, type SongMatch } from '../core/identify.js';
import { wordsBetween } from '../core/lyrics.js';
import type { Session } from '../core/session.js';
import { userAgent } from './appInfo.js';

export interface IdentifyRow {
  markerId: string;
  /** Track number as exported. */
  number: number;
  currentTitle: string;
  match: SongMatch | null;
  alternatives: SongMatch[];
}

let identifying: AbortController | null = null;

export function cancelIdentify(): void {
  identifying?.abort();
}

/**
 * Search lrclib.net for each exported track (user-triggered: sends repeated phrases from the
 * transcript and the album artist). Returns rows for the user to review; changes nothing.
 */
export async function identify(
  session: Session,
  onProgress: (done: number, total: number) => void,
): Promise<{ ok: true; rows: IdentifyRow[]; mainArtist: string | null } | { ok: false; error: string }> {
  const t = await session.lyrics.get();
  if (!t) return { ok: false, error: 'Make a transcript first' };
  if (identifying) return { ok: false, error: 'Already searching' };
  const p = session.project;
  const sr = p.source.sampleRate;
  const total = p.source.totalSamples;
  let n = 0;
  const tracks = p.markers.map((m, i) => ({
    m,
    number: m.excluded ? 0 : ++n,
    lines: m.excluded ? [] : wordsBetween(t, m.sample / sr, (p.markers[i + 1]?.sample ?? total) / sr),
  }));
  identifying = new AbortController();
  try {
    const found = await identifySongs(
      tracks.map((x) => x.lines),
      {
        albumArtist: p.album.albumArtist.trim() || undefined,
        userAgent: userAgent(),
        ...(process.env.SG_LRCLIB_URL ? { endpoint: process.env.SG_LRCLIB_URL, spacingMs: 0 } : {}),
        signal: identifying.signal,
        onProgress,
      },
    );
    const rows = found.map((f) => ({
      markerId: tracks[f.track]!.m.id,
      number: tracks[f.track]!.number,
      currentTitle: tracks[f.track]!.m.title,
      match: f.match,
      alternatives: f.alternatives,
    }));
    const tally = new Map<string, number>();
    for (const r of rows) if (r.match) tally.set(r.match.artist, (tally.get(r.match.artist) ?? 0) + 1);
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
    return { ok: true, rows, mainArtist: top && top[1] >= 2 ? top[0] : null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg === 'Cancelled' || (e as Error).name === 'AbortError' ? 'Cancelled' : `The lyrics search failed: ${msg}` };
  } finally {
    identifying = null;
  }
}
