/** FR-14 from the UI: the one-file option writes a chaptered .m4a and a CUE sheet, outside Apple Music's import. */
import { expect, test } from '@playwright/test';
import { access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readChapters } from '../src/core/chapters.js';
import { makeSweep } from '../tests/fixtures.js';
import { launch, openInApp, tempDir, type Launched } from './app.js';

test('one file with chapters, from the export window', async () => {
  const tmp = await tempDir('sg onefile ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'show.wav');
    await makeSweep(source, { seconds: 30 });
    l = await launch(join(tmp.dir, 'projects'));
    const { page } = l;
    await openInApp(page, source);
    await page.getByTestId('album-title').click();
    await page.getByTestId('album-title').fill('Show');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    for (const k of ['l', 'l', 'm', 'l', 'l', 'm']) await page.keyboard.press(k);
    await expect(page.getByTestId('track-row')).toHaveCount(3);

    await page.keyboard.press('Control+e');
    await page.getByTestId('export-one-file').check();
    await page.getByTestId('export-start').click();
    await expect(page.getByTestId('export-one-file-status')).toContainText('3 chapters', { timeout: 60_000 });

    const dir = join(tmp.dir, 'exports', 'Unknown Artist', 'Show (one file)');
    expect((await readdir(dir)).sort()).toEqual(['Show.cue', 'Show.m4a']);
    expect((await readChapters(join(dir, 'Show.m4a'))).map((c) => c.title)).toEqual(['Track 1', 'Track 2', 'Track 3']);
    // Not copied to Apple Music: only the three tracks would be (no watch folder exists here anyway).
    await expect(access(join(tmp.dir, 'exports', 'Unknown Artist', 'Show', '01 Track 1.m4a'))).resolves.toBeUndefined();
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
