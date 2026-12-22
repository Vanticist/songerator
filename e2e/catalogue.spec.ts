/**
 * Catalogue end to end against fake MusicBrainz and setlist.fm servers: enter a setlist.fm
 * key, find the show, review the proposed titles (one filled in by order), apply; then link a
 * track to a MusicBrainz recording.
 */
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { makeSweep } from '../tests/fixtures.js';
import type { Api } from '../src/shared/api.js';
import { launch, openInApp, saveInApp, tempDir, type Launched } from './app.js';

test('match the setlist, then link a recording', async () => {
  const tmp = await tempDir('sg catalogue ');
  let l: Launched | null = null;
  const seen: { url: string; key: string | null; agent: string | null }[] = [];
  const server = createServer((req, res) => {
    const url = req.url ?? '';
    seen.push({ url, key: (req.headers['x-api-key'] as string) ?? null, agent: req.headers['user-agent'] ?? null });
    res.setHeader('content-type', 'application/json');
    if (url.startsWith('/fm/search/setlists')) {
      res.end(
        JSON.stringify({
          total: 1,
          setlist: [
            {
              id: 's1',
              url: 'https://www.setlist.fm/setlist/test.html',
              eventDate: '09-07-2011',
              artist: { name: 'The Test Band' },
              venue: { name: 'Riverside Park', city: { name: 'London', country: { name: 'United Kingdom' } } },
              sets: { set: [{ song: [{ name: 'Northern Lights' }, { name: 'Second Song' }, { name: 'Last Song' }] }] },
            },
          ],
        }),
      );
    } else if (url.startsWith('/mb/recording')) {
      res.end(
        JSON.stringify({
          recordings: [
            {
              id: 'rec-1',
              score: 100,
              title: 'Northern Lights',
              'artist-credit': [{ name: 'The Test Band', artist: { id: 'a', name: 'The Test Band' } }],
              releases: [{ title: 'Live in London', status: 'Official', 'release-group': { 'primary-type': 'Album', 'secondary-types': ['Live'] } }],
            },
          ],
        }),
      );
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const source = join(tmp.dir, 'show.wav');
    await makeSweep(source, { seconds: 30 });
    l = await launch(join(tmp.dir, 'projects'), { SG_SETLISTFM_URL: `${base}/fm`, SG_MUSICBRAINZ_URL: `${base}/mb` });
    const { page } = l;
    await openInApp(page, source);
    // Three tracks; the first and last have titles, the middle one is unknown.
    await page.evaluate(async () => {
      const api = (window as unknown as { api: Api }).api;
      await api.addMarker(48000 * 10);
      await api.addMarker(48000 * 20);
      const s = await api.getState();
      await api.updateMarker(s!.project.markers[0]!.id, { title: 'Northern Lights (live)' });
      await api.updateMarker(s!.project.markers[2]!.id, { title: 'Last Song' });
      await api.updateAlbum({ albumArtist: 'The Test Band' });
    });

    await page.keyboard.press('Control+K');
    await expect(page.getByTestId('catalogue-dialog')).toBeVisible();
    await page.getByPlaceholder('setlist.fm API key').fill('MY-KEY');
    await page.getByRole('button', { name: 'Save key' }).click();
    await page.getByTestId('setlist-date').fill('2011-07-09');
    await page.getByTestId('setlist-search').click();
    await page.getByTestId('setlist-result').click();
    const matches = page.getByTestId('setlist-matches');
    await expect(matches).toContainText('Second Song');
    await expect(matches).toContainText('by order');
    await page.getByTestId('setlist-apply').click();
    await expect(page.getByTestId('catalogue-dialog')).toHaveCount(0);

    const fm = seen.find((s) => s.url.startsWith('/fm/'))!;
    expect(fm.url).toContain('date=09-07-2011');
    expect(fm.key).toBe('MY-KEY');
    const state = await page.evaluate(() => (window as unknown as { api: Api }).api.getState());
    expect(state!.project.markers.map((m) => m.title)).toEqual(['Northern Lights', 'Second Song', 'Last Song']);
    expect(state!.project.album.setlist).toMatchObject({ id: 's1', venue: 'Riverside Park', date: '2011-07-09' });
    expect(state!.project.album.year).toBe(2011);

    // Link track 1 to a MusicBrainz recording (live).
    await page.keyboard.press('Control+K');
    await page.getByRole('button', { name: 'Recordings (MusicBrainz)' }).click();
    await page.getByTestId('recording-search').click();
    await expect(page.getByTestId('recording-results')).toContainText('live');
    await page.getByTestId('recording-results').getByRole('button', { name: 'Link' }).click();
    const after = await page.evaluate(() => (window as unknown as { api: Api }).api.getState());
    expect(after!.project.markers[0]!.link).toMatchObject({ id: 'rec-1', live: true, release: 'Live in London' });
    const mb = seen.find((s) => s.url.startsWith('/mb/'))!;
    expect(decodeURIComponent(mb.url)).toContain('recording:"Northern Lights" AND artist:"The Test Band"');
    expect(mb.agent).toMatch(/^Songerator\//);

    // Saved with the album.
    await saveInApp(page);
    const saved = await page.evaluate(() => (window as unknown as { api: Api }).api.getState());
    const file = JSON.parse(await readFile(saved!.projectPath!, 'utf8')) as { album: { setlist: { id: string } } };
    expect(file.album.setlist.id).toBe('s1');
  } finally {
    await l?.app.close();
    server.close();
    await tmp.cleanup();
  }
});
