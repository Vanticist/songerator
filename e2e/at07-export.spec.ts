/**
 * AT-07: an exported file has title, artist, album, album artist, track N/M, year, genre,
 * cover art and pgap set. Everything is entered through the UI and exported with Ctrl+E.
 * The spec inspects with AtomicParsley; this reads the same iTunes atoms with src/core/mp4.ts.
 *
 * Also covers FR-13 up to the hand-off: files are copied into the watch folder.
 */
import { expect, test } from '@playwright/test';
import { access, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { probe } from '../src/core/ffmpeg.js';
import { readItunesTags } from '../src/core/mp4.js';
import { makeCover, makeSweep } from '../tests/fixtures.js';
import { launch, openInApp, tempDir, type Launched } from './app.js';

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

test('AT-07: tags, cover art and pgap on every exported file; album copied to Apple Music', async () => {
  const tmp = await tempDir('sg at07 tést ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'lantern room.wav');
    const cover = join(tmp.dir, 'front cover.jpg');
    await makeSweep(source, { seconds: 40 });
    await makeCover(cover);
    const watch = join(tmp.dir, 'Music', 'Apple Music', 'Media', 'Automatically Add to Music');
    await mkdir(watch, { recursive: true });

    l = await launch(join(tmp.dir, 'projects'));
    const { page } = l;
    await openInApp(page, source);

    // Album metadata through the album panel.
    const fill = async (testId: string, value: string) => {
      await page.getByTestId(testId).click();
      await page.getByTestId(testId).fill(value);
      await page.keyboard.press('Enter');
    };
    await fill('album-title', 'Live at the Lantern Room');
    await fill('album-artist', 'Some Band');
    await fill('album-year', '2026');
    await fill('album-genre', 'Rock');
    // Cover art, as a drop would set it.
    await page.evaluate((p) => (window as unknown as { api: { setCover(p: string): Promise<unknown> } }).api.setCover(p), cover);
    await expect(page.getByTestId('cover-image')).toBeVisible();

    // Three tracks: markers at ~10 s and ~25 s.
    await page.keyboard.press('l');
    await page.keyboard.press('l');
    await page.keyboard.press('m');
    await page.keyboard.press('l');
    await page.keyboard.press('l');
    await page.keyboard.press('l');
    await page.keyboard.press('m');
    await expect(page.getByTestId('track-row')).toHaveCount(3);

    // Titles, and a guest artist on track 2.
    const titles = ['Intro', 'Café Song', 'Encore'];
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('track-title').nth(i).click();
      await page.getByTestId('track-title').nth(i).fill(titles[i]!);
      await page.keyboard.press('Enter');
    }
    await page.getByTestId('track-artist').nth(1).click();
    await page.getByTestId('track-artist').nth(1).fill('Guest Singer');
    await page.keyboard.press('Enter');

    // Export with Ctrl+E.
    await page.keyboard.press('Control+e');
    await expect(page.getByTestId('export-dialog')).toBeVisible();
    await expect(page.getByTestId('export-album-dir')).toContainText(join('Some Band', 'Live at the Lantern Room'));
    await expect(page.getByTestId('export-warnings')).toHaveCount(0);
    await page.getByTestId('export-start').click();
    await expect(page.getByTestId('export-summary')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('export-summary')).toContainText('Exported 3 tracks');

    const albumDir = join(tmp.dir, 'exports', 'Some Band', 'Live at the Lantern Room');
    const files = ['01 Intro.m4a', '02 Café Song.m4a', '03 Encore.m4a'].map((f) => join(albumDir, f));
    for (let i = 0; i < 3; i++) {
      const tags = await readItunesTags(files[i]!);
      const text = (k: string) => tags.get(k)?.value.toString('utf8');
      expect(text('\u00a9nam')).toBe(titles[i]);
      expect(text('\u00a9ART')).toBe(i === 1 ? 'Guest Singer' : 'Some Band');
      expect(text('\u00a9alb')).toBe('Live at the Lantern Room');
      expect(text('aART')).toBe('Some Band');
      expect(text('\u00a9day')).toBe('2026');
      expect(text('\u00a9gen')).toBe('Rock');
      const trkn = tags.get('trkn')!.value;
      expect([trkn.readUInt16BE(2), trkn.readUInt16BE(4)]).toEqual([i + 1, 3]);
      const disk = tags.get('disk')!.value;
      expect([disk.readUInt16BE(2), disk.readUInt16BE(4)]).toEqual([1, 1]);
      expect(tags.get('covr')?.value.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      expect(tags.get('pgap')?.value.at(-1)).toBe(1);
      expect((await probe(files[i]!)).codec).toBe('alac');
    }

    // FR-13: the album was copied (not moved) into Apple Music's watch folder.
    await expect(page.getByTestId('export-apple-status')).toBeVisible();
    expect((await readdir(watch)).sort()).toEqual(['01 Intro.m4a', '02 Café Song.m4a', '03 Encore.m4a']);
    for (const f of files) expect(await exists(f)).toBe(true);

    // Exporting again asks before replacing.
    await page.getByRole('button', { name: 'Done' }).click();
    await page.keyboard.press('Control+e');
    await page.getByTestId('export-start').click();
    await expect(page.getByTestId('export-start')).toHaveText('Replace and export');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('export-dialog')).toHaveCount(0);

    // Album edits are undoable like everything else.
    await page.keyboard.press('Control+z'); // the guest artist
    await expect(page.getByTestId('track-artist').nth(1)).toHaveValue('');
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
