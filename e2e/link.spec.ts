/**
 * "Open link…" end to end with the real yt-dlp (downloaded once into %TEMP% by
 * tests/tools.test.ts) and a local web server standing in for the site.
 */
import { expect, test } from '@playwright/test';
import { createReadStream, statSync } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolStore } from '../src/core/tools.js';
import { makeMp3, makeSweep } from '../tests/fixtures.js';
import { launch, tempDir, type Launched } from './app.js';

const TOOLS = join(tmpdir(), 'songerator-test-tools');

test('paste a link, download, open, and fill the project from the link', async () => {
  const store = new ToolStore(TOOLS);
  if (!(await store.path('yt-dlp'))) await store.install('yt-dlp');
  const tmp = await tempDir('sg link ');
  let l: Launched | null = null;
  const wav = join(tmp.dir, 'show.wav');
  const mp3 = join(tmp.dir, 'show.mp3');
  await makeSweep(wav, { seconds: 30 });
  await makeMp3(wav, mp3);
  const server = createServer((_q, res) => {
    res.writeHead(200, { 'content-length': statSync(mp3).size, 'content-type': 'audio/mpeg' });
    createReadStream(mp3).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/Live%20Show.mp3`;
  try {
    l = await launch(join(tmp.dir, 'projects'), { SG_TOOLS_DIR: TOOLS });
    const { page } = l;
    await page.waitForTimeout(300);
    // Paste a link on the empty window.
    await page.evaluate((u) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', u);
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }));
    }, url);
    await expect(page.getByTestId('link-url')).toHaveValue(url);
    await page.getByTestId('link-check').click();
    // yt-dlp can take several seconds just to start (antivirus scans the exe).
    await expect(page.getByTestId('link-info')).toContainText('Generic', { timeout: 30_000 });
    await page.getByTestId('link-open').click();
    await expect(page.getByTestId('waveform')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await expect(page.getByTestId('toast')).toContainText('Opened "Live Show" with album details from the link');
    await expect(page.getByTestId('album-title')).toHaveValue('Live Show');
    await expect(access(join(tmp.dir, 'projects', 'Downloads'))).resolves.toBeUndefined();

    // A project that already has details is never overwritten; undo makes it fresh again.
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('album-title')).toHaveValue('');

    // Chapters from a link fill a fresh project (as YouTube chapters would).
    const r = await page.evaluate(() =>
      (window as unknown as { api: { linkApply: (...a: unknown[]) => Promise<{ ok: boolean; applied: string[] }> } }).api.linkApply(
        {
          id: 'x',
          url: '',
          title: 'Live Show',
          channel: 'Band',
          year: 2024,
          durationSec: 30,
          site: 'Youtube',
          isLive: false,
          thumbnail: null,
          markersFrom: 'chapters',
          markers: [
            { seconds: 0, title: 'Intro' },
            { seconds: 10, title: 'Song Two' },
            { seconds: 20.5, title: 'Song Three' },
          ],
        },
        null,
        { details: true, markers: true },
      ),
    );
    expect(r).toMatchObject({ ok: true, applied: ['album details', '3 markers'] });
    await expect(page.getByTestId('track-row')).toHaveCount(3);
    await expect(page.getByTestId('album-title')).toHaveValue('Live Show');
  } finally {
    server.close();
    await l?.app.close();
    await tmp.cleanup();
  }
});

test('asks before downloading yt-dlp', async () => {
  const tmp = await tempDir('sg link consent ');
  let l: Launched | null = null;
  try {
    const empty = join(tmp.dir, 'tools');
    await mkdir(empty);
    l = await launch(join(tmp.dir, 'projects'), { SG_TOOLS_DIR: empty });
    const { page } = l;
    await page.keyboard.press('Control+l');
    await page.getByTestId('link-url').fill('https://example.com/show');
    await page.getByTestId('link-check').click();
    await expect(page.getByTestId('tool-consent')).toContainText('yt-dlp');
    await expect(page.getByTestId('tool-download')).toContainText('Download (18 MB)');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('tool-consent')).toHaveCount(0);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
