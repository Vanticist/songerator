/**
 * setlist.fm search (https://api.setlist.fm, free with an API key the user applies for):
 * find the concert a recording is of and its setlist. Sends only the artist and the date,
 * year, city or venue the user typed, when they search.
 */
import { ThrottledJson } from '../net.js';
import type { Setlist, SetlistSong } from './types.js';

export const SETLISTFM = 'https://api.setlist.fm/rest/1.0';

interface FmSetlist {
  id: string;
  url: string;
  eventDate: string; // dd-MM-yyyy
  artist: { name: string };
  venue: { name: string; city: { name: string; country: { name: string } } };
  tour?: { name: string };
  sets: { set: { name?: string; encore?: number; song?: { name: string; tape?: boolean; cover?: { name: string }; info?: string }[] }[] };
}

export interface SetlistQuery {
  artist: string;
  /** YYYY-MM-DD: the exact show. */
  date?: string;
  year?: number;
  city?: string;
  venue?: string;
  page?: number;
}

export function toSetlist(s: FmSetlist): Setlist {
  const [d, m, y] = s.eventDate.split('-');
  const songs: SetlistSong[] = [];
  let encores = 0;
  for (const set of s.sets.set) {
    const name = set.name || (set.encore ? `Encore${++encores > 1 ? ` ${encores}` : ''}` : 'Set');
    for (const song of set.song ?? []) {
      if (!song.name?.trim()) continue;
      songs.push({
        name: song.name,
        set: name,
        ...(song.tape ? { tape: true } : {}),
        ...(song.cover ? { cover: song.cover.name } : {}),
        ...(song.info ? { info: song.info } : {}),
      });
    }
  }
  return {
    ref: {
      source: 'setlist.fm',
      id: s.id,
      url: s.url,
      artist: s.artist.name,
      date: `${y}-${m}-${d}`,
      venue: s.venue.name,
      city: s.venue.city.name,
      country: s.venue.city.country.name,
      ...(s.tour ? { tour: s.tour.name } : {}),
    },
    songs,
  };
}

export class SetlistFm {
  private readonly http: ThrottledJson;
  private readonly endpoint: string;

  constructor(opts: { apiKey: string; userAgent: string; fetchImpl?: typeof fetch; signal?: AbortSignal; endpoint?: string; spacingMs?: number }) {
    this.endpoint = opts.endpoint ?? SETLISTFM;
    this.http = new ThrottledJson({
      service: 'setlist.fm',
      spacingMs: opts.spacingMs ?? 600,
      userAgent: opts.userAgent,
      headers: { 'x-api-key': opts.apiKey, 'Accept-Language': 'en' },
      fetchImpl: opts.fetchImpl,
      signal: opts.signal,
    });
  }

  /** Concerts matching the query, newest first (setlist.fm answers 404 for "none"). */
  async search(q: SetlistQuery): Promise<{ setlists: Setlist[]; total: number }> {
    const p = new URLSearchParams({ artistName: q.artist, p: String(q.page ?? 1) });
    if (q.date) {
      const [y, m, d] = q.date.split('-');
      p.set('date', `${d}-${m}-${y}`);
    }
    if (q.year && !q.date) p.set('year', String(q.year));
    if (q.city) p.set('cityName', q.city);
    if (q.venue) p.set('venueName', q.venue);
    const body = await this.http.get<{ setlist?: FmSetlist[]; total?: number }>(`${this.endpoint}/search/setlists?${p.toString()}`, { notFound: {} });
    return { setlists: (body.setlist ?? []).map(toSetlist).filter((s) => s.songs.length), total: body.total ?? 0 };
  }
}
