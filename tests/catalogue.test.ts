import { describe, expect, it } from 'vitest';
import { alignToSetlist, lyricsMention, titleSimilarity, type AlignTrack } from '../src/core/catalogue/align.js';
import { MusicBrainz } from '../src/core/catalogue/musicbrainz.js';
import { SetlistFm } from '../src/core/catalogue/setlistfm.js';
import type { SetlistSong } from '../src/core/catalogue/types.js';

const songs: SetlistSong[] = ['Intro Jam', 'Around the Sun', 'Glass Harbour', 'Blue Motel', "Don't Wait", 'Wildfire', 'Over the River', 'Hold On Tight'].map(
  (name, i) => ({ name, set: i < 7 ? 'Set' : 'Encore', ...(i === 0 ? { tape: true } : {}) }),
);
const t = (id: string, title = '', o: Partial<AlignTrack> = {}): AlignTrack => ({ id, title, excluded: false, ...o });

describe('setlist matching', () => {
  it('compares titles and finds song names in lyrics', () => {
    expect(titleSimilarity("Don't Wait (Live)", 'Dont Wait')).toBe(1);
    expect(titleSimilarity('Over the River', 'River')).toBeCloseTo(1 / 3);
    expect(lyricsMention('and i never want to feel the way i felt that night take me where the lights go down', 'Over the River')).toBe(0);
    expect(lyricsMention('dream of wildfire, dream of wildfire', 'Wildfire')).toBe(0.7);
    expect(lyricsMention('all you need is love', 'Love')).toBe(0);
  });

  it('fills an unknown track from its neighbours, in setlist order', () => {
    const tracks = [
      t('a', 'Around the Sun'),
      t('b', 'Glass Harbour'),
      t('c'),
      t('d', "Don't Wait"),
      t('e', '', { lyrics: 'dream of wildfire' }),
      t('f', 'Over the River'),
    ];
    const r = alignToSetlist(tracks, songs);
    expect(r.map((x) => [x.title, x.basis])).toEqual([
      ['Around the Sun', 'title'],
      ['Glass Harbour', 'title'],
      ['Blue Motel', 'order'],
      ["Don't Wait", 'title'],
      ['Wildfire', 'lyrics'],
      ['Over the River', 'title'],
    ]);
  });

  it('skips excluded tracks and songs missing from the recording', () => {
    const tracks = [t('talk', 'Hello Berlin', { excluded: true }), t('a', 'Glass Harbour'), t('b', 'Over the River'), t('c')];
    const r = alignToSetlist(tracks, songs);
    expect(r.map((x) => x.title)).toEqual([null, 'Glass Harbour', 'Over the River', 'Hold On Tight']);
  });

  it('never forces a track that clearly is another song', () => {
    const r = alignToSetlist([t('a', 'Glass Harbour'), t('b', 'Some Unlisted Song Title'), t('c', 'Over the River')], songs);
    expect(r[1]!.basis).toBe('order');
    const r2 = alignToSetlist([t('a', 'Glass Harbour'), t('b', 'Hold On Tight'), t('c', 'Blue Motel')], songs);
    // Out of setlist order: the alignment keeps the stronger order and leaves one out.
    expect(r2.filter((x) => x.basis === 'title').length).toBe(2);
  });
});

const fakeFetch = (routes: Record<string, { status?: number; body?: unknown }>, seen: { url: string; headers: Headers }[] = []) =>
  (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString();
    seen.push({ url, headers: new Headers(init?.headers) });
    const key = Object.keys(routes).find((k) => url.includes(k));
    const r = key ? routes[key]! : { status: 404 };
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

describe('MusicBrainz', () => {
  it('searches recordings by title and artist and flags live ones', async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const mb = new MusicBrainz({
      userAgent: 'TestApp/1.0',
      spacingMs: 0,
      fetchImpl: fakeFetch(
        {
          '/recording': {
            body: {
              recordings: [
                {
                  id: 'r1',
                  score: 100,
                  title: 'Glass Harbour',
                  length: 215000,
                  'first-release-date': '1999-05-25',
                  'artist-credit': [{ name: 'Velvet Engines', artist: { id: 'a1', name: 'Velvet Engines' } }],
                  releases: [{ title: 'Wildfire', status: 'Official', 'release-group': { 'primary-type': 'Album' } }],
                },
                {
                  id: 'r2',
                  score: 95,
                  title: 'Glass Harbour',
                  disambiguation: 'live, 2011-07-09: Riverside Park',
                  'artist-credit': [{ name: 'Velvet Engines', artist: { id: 'a1', name: 'Velvet Engines' } }],
                  releases: [
                    { title: 'Live in Riverside Park', status: 'Official', 'release-group': { 'primary-type': 'Album', 'secondary-types': ['Live'] } },
                  ],
                },
              ],
            },
          },
        },
        seen,
      ),
    });
    const r = await mb.searchRecordings('Glass "Harbour"', 'Velvet Engines');
    expect(r.map((x) => [x.id, x.live, x.release, x.length ?? null])).toEqual([
      ['r1', false, 'Wildfire', 215],
      ['r2', true, 'Live in Riverside Park', null],
    ]);
    expect(decodeURIComponent(seen[0]!.url)).toContain('recording:"Glass \\"Harbour\\"" AND artist:"Velvet Engines"');
    expect(seen[0]!.headers.get('user-agent')).toBe('TestApp/1.0');
  });
});

describe('setlist.fm', () => {
  const body = {
    total: 1,
    setlist: [
      {
        id: 's1',
        url: 'https://www.setlist.fm/setlist/x.html',
        eventDate: '09-07-2011',
        artist: { name: 'Velvet Engines' },
        venue: { name: 'Riverside Park', city: { name: 'London', country: { name: 'United Kingdom' } } },
        tour: { name: 'Long Way Round' },
        sets: {
          set: [
            {
              song: [{ name: 'Intro Jam', tape: true }, { name: "Don't Wait" }, { name: 'Paper Lanterns', cover: { name: 'Paper Saints' } }],
            },
            { encore: 1, song: [{ name: 'Hold On Tight' }] },
          ],
        },
      },
    ],
  };

  it('finds a show by artist and date, with the key, and reads its sets', async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const fm = new SetlistFm({ apiKey: 'KEY', userAgent: 'TestApp/1.0', spacingMs: 0, fetchImpl: fakeFetch({ '/search/setlists': { body } }, seen) });
    const { setlists } = await fm.search({ artist: 'Velvet Engines', date: '2011-07-09' });
    expect(seen[0]!.url).toContain('date=09-07-2011');
    expect(seen[0]!.headers.get('x-api-key')).toBe('KEY');
    expect(setlists[0]!.ref).toMatchObject({ date: '2011-07-09', venue: 'Riverside Park', city: 'London', tour: 'Long Way Round' });
    expect(setlists[0]!.songs.map((s) => [s.name, s.set, s.tape ?? false, s.cover ?? null])).toEqual([
      ['Intro Jam', 'Set', true, null],
      ["Don't Wait", 'Set', false, null],
      ['Paper Lanterns', 'Set', false, 'Paper Saints'],
      ['Hold On Tight', 'Encore', false, null],
    ]);
  });

  it('treats "not found" as no shows, and explains a refused key', async () => {
    const fm = new SetlistFm({ apiKey: 'K', userAgent: 'T', spacingMs: 0, fetchImpl: fakeFetch({}) });
    expect((await fm.search({ artist: 'Nobody' })).setlists).toEqual([]);
    const bad = new SetlistFm({ apiKey: 'K', userAgent: 'T', spacingMs: 0, fetchImpl: fakeFetch({ '/search': { status: 403, body: {} } }) });
    await expect(bad.search({ artist: 'X' })).rejects.toThrow(/API key/);
  });
});
