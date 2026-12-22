/**
 * AT-15 (milestone 15): identify a song by typing its name and pressing Enter. MusicBrainz (a
 * fake here) gets one request per Enter and none while typing; choosing a result sets the
 * title, artist and link as one undo step.
 */
import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { makeSweep } from '../tests/fixtures.js';
import type { Api } from '../src/shared/api.js';
import { launch, openInApp, tempDir, type Launched } from './app.js';

test('AT-15: identify a song: one request per Enter, applied as one undo step', async () => {
  const tmp = await tempDir('sg identify ');
  let l: Launched | null = null;
  const queries: string[] = [];
  const server = createServer((req, res) => {
    const url = decodeURIComponent(req.url ?? '');
    res.setHeader('content-type', 'application/json');
    if (!url.startsWith('/mb/recording')) {
      res.statusCode = 404;
      return res.end('{}');
    }
    queries.push(url);
    res.end(
      JSON.stringify({
        recordings: [
          {
            id: 'rec-live',
            score: 100,
            title: 'Northern Lights',
            length: 245000,
            'artist-credit': [{ name: 'The Test Band' }],
            releases: [{ title: 'Live in London', status: 'Official', 'release-group': { 'primary-type': 'Album', 'secondary-types': ['Live'] } }],
          },
          {
            id: 'rec-studio',
            score: 90,
            title: 'Northern Lights',
            'artist-credit': [{ name: 'The Test Band' }],
            releases: [{ title: 'Skies', status: 'Official', 'release-group': { 'primary-type': 'Album' } }],
          },
        ],
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const source = join(tmp.dir, 'show.wav');
    await makeSweep(source, { seconds: 30 });
    l = await launch(join(tmp.dir, 'projects'), { SG_MUSICBRAINZ_URL: `${base}/mb` });
    const { page } = l;
    await openInApp(page, source);
    await page.evaluate(() => (window as unknown as { api: Api }).api.updateAlbum({ albumArtist: 'The Test Band' }));

    await page.getByTestId('track-identify').first().click();
    const dialog = page.getByTestId('identify-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('identify-artist')).toHaveValue('The Test Band');

    // Typing sends nothing.
    await page.getByTestId('identify-song').pressSequentially('Northern Ligh', { delay: 20 });
    await page.waitForTimeout(800);
    expect(queries).toHaveLength(0);

    // Each Enter is one request.
    await page.getByTestId('identify-song').press('Enter');
    await expect(page.getByTestId('identify-list')).toContainText('Live in London');
    expect(queries).toHaveLength(1);
    await page.getByTestId('identify-song').fill('Northern Lights');
    await page.waitForTimeout(500);
    expect(queries).toHaveLength(1);
    await page.getByTestId('identify-song').press('Enter');
    await expect.poll(() => queries.length).toBe(2);
    expect(queries[1]).toContain('recording:"Northern Lights" AND artist:"The Test Band"');

    // Use the live recording: title, artist and link in one step.
    await page.getByTestId('identify-list').getByRole('button', { name: 'Use' }).first().click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('track-title').first()).toHaveValue('Northern Lights');
    let state = await page.evaluate(() => (window as unknown as { api: Api }).api.getState());
    expect(state!.project.markers[0]).toMatchObject({ title: 'Northern Lights', artist: 'The Test Band', link: { id: 'rec-live', live: true } });
    await expect(page.getByTestId('track-identify').first()).toHaveAttribute('title', /Identified/);

    await page.keyboard.press('Control+z');
    state = await page.evaluate(() => (window as unknown as { api: Api }).api.getState());
    expect(state!.project.markers[0]).toMatchObject({ title: '' });
    expect(state!.project.markers[0]!.link ?? null).toBeNull();
    expect(state!.project.markers[0]!.artist ?? null).toBeNull();
    expect(state!.project.album.albumArtist).toBe('The Test Band'); // only the one step was undone
  } finally {
    await l?.app.close();
    server.close();
    await tmp.cleanup();
  }
});
