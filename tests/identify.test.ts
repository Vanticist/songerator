import { describe, expect, it } from 'vitest';
import { cleanTitle, identifySongs, lyricsScore, searchPhrases, words } from '../src/core/identify.js';

const LANTERNS = `Paper lanterns, floating on the water
Hold me closer, light the way
Hold me closer, light the way
Paper lanterns, carry me home`;
const OTHER = `Driving down the road tonight
The lights are low and the night is long
Driving down the road tonight`;
const seg = (text: string, i: number) => ({ start: i, end: i + 1, text });
const heard = (lyrics: string) => lyrics.split('\n').map(seg);

/** A fake LRCLIB: the same song by two artists, plus an unrelated one. */
function fakeLrclib(calls: string[]): typeof fetch {
  const db = [
    { trackName: 'Paper Lanterns', artistName: 'Paper Saints', plainLyrics: LANTERNS },
    { trackName: 'Velvet Engines - Paper Lanterns [Official Audio]', artistName: 'Velvet Engines', plainLyrics: LANTERNS },
    { trackName: 'Night Drive', artistName: 'Someone', plainLyrics: OTHER },
  ];
  return (async (url: string) => {
    const q = words(decodeURIComponent(new URL(url).searchParams.get('q')!));
    calls.push(q.join(' '));
    const hits = db.filter((d) => q.some((w) => words(`${d.trackName} ${d.artistName}`).includes(w)));
    return new Response(JSON.stringify(hits), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('identify songs from lyrics', () => {
  it('scores lyrics by heard words and word pairs', () => {
    const w = words('hold me closer light the way paper lanterns floating on the water');
    expect(lyricsScore(w, LANTERNS)).toBeGreaterThan(0.8);
    expect(lyricsScore(w, OTHER)).toBeLessThan(0.2);
  });

  it('searches the repeated, title-like phrases', () => {
    expect(searchPhrases(['Hold on tight, hold on tight', 'hold on tight now', 'what you need is what you hold'])[0]).toBe('hold on tight');
  });

  it('cleans titles', () => {
    expect(cleanTitle('Velvet Engines - Paper Lanterns [Official Audio]', 'Velvet Engines')).toBe('Paper Lanterns');
    expect(cleanTitle('Velvet Engines - Wildfire - Wildfire', 'Velvet Engines')).toBe('Wildfire');
    expect(cleanTitle('Over the River - Remastered 2006', 'X')).toBe('Over the River');
    expect(cleanTitle('Paper Lanterns [Paper Saints]', 'X')).toBe('Paper Lanterns');
    expect(cleanTitle('Northern Lights (Live at the Old Mill)', 'X')).toBe('Northern Lights');
  });

  it('picks the album artist’s version of a covered song, and the show’s main artist without one', async () => {
    const calls: string[] = [];
    const tracks = [heard(LANTERNS), [], heard(OTHER)];
    const cover = await identifySongs(tracks, { albumArtist: 'Velvet Engines', fetchImpl: fakeLrclib(calls), spacingMs: 0 });
    expect(cover.map((r) => r.track)).toEqual([0, 2]);
    expect(cover[0]!.match).toMatchObject({ title: 'Paper Lanterns', artist: 'Velvet Engines' });
    expect(cover[1]!.match).toMatchObject({ title: 'Night Drive' });
    expect(calls.some((c) => c.startsWith('velvet engines'))).toBe(true);

    const originals = await identifySongs(tracks, { albumArtist: 'Paper Saints', fetchImpl: fakeLrclib([]), spacingMs: 0 });
    expect(originals[0]!.match?.artist).toBe('Paper Saints');
  });

  it('retries when the service is busy and leaves unmatched tracks empty', async () => {
    let n = 0;
    const busy = (async () =>
      ++n === 1 ? new Response('', { status: 429, headers: { 'retry-after': '0.01' } }) : new Response('[]', { status: 200 })) as unknown as typeof fetch;
    const r = await identifySongs([heard(OTHER)], { fetchImpl: busy, spacingMs: 0 });
    expect(n).toBeGreaterThan(1);
    expect(r[0]!.match).toBeNull();
  });
});
