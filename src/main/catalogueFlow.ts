/**
 * The catalogue: search MusicBrainz for recordings and setlist.fm for shows, and match a
 * show's setlist to the open recording's tracks. Only runs when the user searches.
 */
import { alignToSetlist } from '../core/catalogue/align.js';
import { MusicBrainz, type RecordingCandidate } from '../core/catalogue/musicbrainz.js';
import { SetlistFm, type SetlistQuery } from '../core/catalogue/setlistfm.js';
import type { Setlist, SetlistMatch } from '../core/catalogue/types.js';
import { wordsBetween } from '../core/lyrics.js';
import type { Session } from '../core/session.js';
import { userAgent } from './appInfo.js';
import { getSettings } from './appSettings.js';

type Result<T> = ({ ok: true } & T) | { ok: false; error: string; needsKey?: boolean };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// One client per service for the app's life: its spacing and cache then span every search.
let mb: MusicBrainz | null = null;
let fm: { key: string; client: SetlistFm } | null = null;

export async function searchRecordings(title: string, artist: string): Promise<Result<{ candidates: RecordingCandidate[] }>> {
  if (!title.trim()) return { ok: false, error: 'Type a title to search for' };
  mb ??= new MusicBrainz({
    userAgent: userAgent(),
    endpoint: process.env.SG_MUSICBRAINZ_URL || undefined,
    spacingMs: process.env.SG_MUSICBRAINZ_URL ? 0 : undefined,
  });
  try {
    return { ok: true, candidates: await mb.searchRecordings(title, artist) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

export async function searchSetlists(q: SetlistQuery): Promise<Result<{ setlists: Setlist[]; total: number }>> {
  const key = (await getSettings()).setlistFmApiKey;
  if (!key) return { ok: false, error: 'A setlist.fm API key is needed', needsKey: true };
  if (!q.artist.trim()) return { ok: false, error: 'Type the artist' };
  if (fm?.key !== key) {
    const endpoint = process.env.SG_SETLISTFM_URL || undefined;
    fm = { key, client: new SetlistFm({ apiKey: key, userAgent: userAgent(), endpoint, spacingMs: endpoint ? 0 : undefined }) };
  }
  try {
    return { ok: true, ...(await fm.client.search(q)) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** Proposed title per track from the setlist, using titles and (if there is one) the transcript. */
export async function matchSetlist(session: Session, setlist: Setlist): Promise<SetlistMatch[]> {
  const transcript = await session.lyrics.get();
  const { sampleRate: sr, totalSamples } = session.wav;
  const ms = session.project.markers;
  const tracks = ms.map((m, i) => ({
    id: m.id,
    title: m.title,
    excluded: m.excluded,
    ...(transcript
      ? {
          lyrics: wordsBetween(transcript, m.sample / sr, (ms[i + 1]?.sample ?? totalSamples) / sr)
            .map((w) => w.text)
            .join(' '),
        }
      : {}),
  }));
  return alignToSetlist(tracks, setlist.songs);
}
