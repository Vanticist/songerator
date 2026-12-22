/**
 * MusicBrainz recording search (https://musicbrainz.org, free, no key): find the catalogued
 * recordings of a song, studio and live, to link a track to (like Jellyfin's "Identify").
 * MusicBrainz asks for at most one request per second and a User-Agent naming the app.
 * Sends only the title and artist typed or shown, when the user searches.
 */
import { ThrottledJson } from '../net.js';
import type { RecordingLink } from './types.js';

export const MUSICBRAINZ = 'https://musicbrainz.org/ws/2';

interface MbRecording {
  id: string;
  score: number;
  title: string;
  length?: number;
  disambiguation?: string;
  'first-release-date'?: string;
  'artist-credit'?: { name: string; joinphrase?: string; artist: { id: string; name: string } }[];
  releases?: { title: string; date?: string; status?: string; 'release-group'?: { 'primary-type'?: string; 'secondary-types'?: string[] } }[];
}

export interface RecordingCandidate extends RecordingLink {
  /** MusicBrainz's own match score, 0–100. */
  score: number;
  /** Seconds, when known. */
  length?: number;
  disambiguation?: string;
}

/** Lucene needs quotes and backslashes escaped inside a phrase. */
const phrase = (s: string) => `"${s.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

export class MusicBrainz {
  private readonly http: ThrottledJson;

  constructor(opts: { userAgent: string; fetchImpl?: typeof fetch; signal?: AbortSignal; endpoint?: string; spacingMs?: number }) {
    this.endpoint = opts.endpoint ?? MUSICBRAINZ;
    this.http = new ThrottledJson({
      service: 'MusicBrainz',
      spacingMs: opts.spacingMs ?? 1100,
      userAgent: opts.userAgent,
      fetchImpl: opts.fetchImpl,
      signal: opts.signal,
    });
  }

  private readonly endpoint: string;

  /** Recordings of `title` (by `artist`, when given), best first; live versions are flagged. */
  async searchRecordings(title: string, artist?: string, limit = 25): Promise<RecordingCandidate[]> {
    const q = [`recording:${phrase(title)}`, ...(artist?.trim() ? [`artist:${phrase(artist.trim())}`] : [])].join(' AND ');
    const body = await this.http.get<{ recordings?: MbRecording[] }>(`${this.endpoint}/recording?fmt=json&limit=${limit}&query=${encodeURIComponent(q)}`);
    return (body.recordings ?? []).map(toCandidate);
  }
}

export function toCandidate(r: MbRecording): RecordingCandidate {
  const credit = (r['artist-credit'] ?? []).map((c) => c.name + (c.joinphrase ?? '')).join('');
  const releases = r.releases ?? [];
  const live = /\blive\b/i.test(r.disambiguation ?? '') || releases.some((x) => x['release-group']?.['secondary-types']?.includes('Live'));
  // Prefer an official album to name the recording by.
  const release =
    releases.find((x) => x.status === 'Official' && x['release-group']?.['primary-type'] === 'Album' && !x['release-group']?.['secondary-types']?.length) ??
    releases.find((x) => x.status === 'Official') ??
    releases[0];
  return {
    source: 'musicbrainz',
    id: r.id,
    title: r.title,
    artist: credit,
    live,
    ...(release ? { release: release.title } : {}),
    ...(r['first-release-date'] ? { date: r['first-release-date'] } : {}),
    score: r.score,
    ...(r.length ? { length: Math.round(r.length / 1000) } : {}),
    ...(r.disambiguation ? { disambiguation: r.disambiguation } : {}),
  };
}
