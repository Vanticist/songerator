/**
 * AT-12 / AT-13 (milestone 13): listening asks nothing and saves nothing; Make an album names
 * it; closing with unsaved work asks first; the .sgtr is small and restores everything in a
 * fresh app, from the start screen's recent albums.
 */
import { expect, test } from '@playwright/test';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { makeCover, makeSweep } from '../tests/fixtures.js';
import { albumPath, launch, openInApp, saveInApp, tempDir, uiStarts, type Launched } from './app.js';

/** Ask the window to close, as the X button does. */
async function closeWindow(l: Launched): Promise<void> {
  await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
}

test('AT-12: listen without a file; make, save and reopen an album; closing asks about unsaved work', async () => {
  const tmp = await tempDir('sg e2e album ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'live show.wav');
    await makeSweep(source, { seconds: 60 });
    const projects = join(tmp.dir, 'projects');
    // Cancel answers the "Save changes?" question: the window must stay open.
    l = await launch(projects, { SG_TEST_UNSAVED: 'cancel' });
    let { page } = l;
    await expect(page.getByTestId('start-listen')).toBeVisible();

    // Listen: no naming, no album tools, nothing to save.
    await openInApp(page, source, { listen: true });
    await expect(page.getByTestId('listen-view')).toBeVisible();
    await expect(page.getByTestId('name-album')).toHaveCount(0);
    await expect(page.getByTestId('status-name')).toContainText('Listening');
    await expect(page.getByTestId('toolbar-save')).toHaveCount(0);
    await page.keyboard.press('l');
    await page.keyboard.press('m'); // not a split in Listen
    await expect(page.getByTestId('track-row')).toHaveCount(0);
    // Closing while listening asks nothing.
    expect(await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle())).not.toMatch(/^\*/);

    // Make an album: name it, then split.
    await page.getByRole('button', { name: 'Make an album…' }).click();
    await page.getByTestId('name-title').fill('Live Test');
    await page.getByTestId('name-artist').fill('Velvet Engines');
    await page.getByTestId('name-make').click();
    await expect(page.getByTestId('album-view')).toBeVisible();
    await expect(page.getByTestId('save-status')).toHaveText('Not saved yet');
    await page.keyboard.press('l');
    await page.keyboard.press('m');
    await expect(page.getByTestId('track-row')).toHaveCount(2);
    const cover = join(tmp.dir, 'cover.png');
    await makeCover(cover);
    await page.evaluate((p) => (window as unknown as { api: { setCover(p: string): Promise<unknown> } }).api.setCover(p), cover);

    // Unsaved: the X asks, Cancel keeps the window and the work.
    await closeWindow(l);
    await page.waitForTimeout(500);
    expect(page.isClosed()).toBe(false);
    expect(await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle())).toMatch(/^\* Live Test/);

    await saveInApp(page);
    const file = albumPath(projects, 'live show');
    expect((await stat(file)).size).toBeLessThan(1 << 20);
    const json = JSON.parse(await readFile(file, 'utf8'));
    expect(json).toMatchObject({ format: 'songerator-album', album: { title: 'Live Test', albumArtist: 'Velvet Engines', cover: { type: 'image/png' } } });
    expect(json.markers).toHaveLength(2);
    const starts = await uiStarts(page);

    // Unsaved again; switching to Listen keeps the album; Home asks (Cancel) and stays.
    await page.getByTestId('track-title').first().fill('Opener');
    await page.getByTestId('track-title').first().press('Enter');
    await expect(page.getByTestId('save-status')).toHaveText('Unsaved changes');
    await page.getByTestId('view-listen').click();
    await expect(page.getByTestId('listen-view')).toBeVisible();
    await page.getByTestId('view-album').click();
    await expect(page.getByTestId('track-row')).toHaveCount(2);
    await saveInApp(page);
    await closeWindow(l);
    await expect.poll(() => l!.app.windows().length).toBe(0);
    await l.app.close();
    l = null;

    // A fresh app: the album is in the recent list and restores everything.
    l = await launch(projects);
    page = l.page;
    await expect(page.getByTestId('recent-albums')).toContainText('live show');
    await page.getByTestId('recent-albums').getByText('live show', { exact: true }).click();
    await expect(page.getByTestId('waveform')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await expect(page.getByTestId('album-view')).toBeVisible();
    expect(await uiStarts(page)).toEqual(starts);
    await expect(page.getByTestId('track-title').first()).toHaveValue('Opener');
    await expect(page.getByTestId('save-status')).toHaveText('Saved');
    // Nothing of the recording's derived data sits next to the album: it is in the library.
    expect((await readdir(join(tmp.dir, 'albums'))).sort()).toEqual(['live show.sgtr']);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
