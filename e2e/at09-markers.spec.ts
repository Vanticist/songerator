/** AT-09: paste a 12-line tracklist; 12 titled, snapped markers. Plus split suggestions through the UI (FR-09). */
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { isZeroCrossing } from '../src/core/snap.js';
import { readWavInfo } from '../src/core/wav.js';
import { makeGapped, makeSweep } from '../tests/fixtures.js';
import { albumPath, fileStarts, launch, openInApp, saveInApp, tempDir, uiStarts, type Launched } from './app.js';

const SR = 48000;

test('AT-09: a pasted 12-line tracklist becomes 12 titled, snapped markers', async () => {
  const tmp = await tempDir('sg e2e tést ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'show 150s.wav');
    await makeSweep(source, { seconds: 150 });
    l = await launch(join(tmp.dir, 'projects'));
    const { page } = l;
    await openInApp(page, source);

    const titles = ['Intro', 'Song Two', 'Ça Va, Mon Été', 'Encore: Part 1', '雨', 'Song Six', 'Song 7', 'Song 8', 'Song 9', 'Song 10', 'Song 11', 'Outro'];
    const times = titles.map((_, i) => i * 12 + (i ? 0.37 : 0)); // off the whole seconds, so snapping has work to do
    const fmt = (t: number) =>
      `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}${t % 1 ? `.${String(Math.round((t % 1) * 1000)).padStart(3, '0')}` : ''}`;
    const text = ['Setlist', ...titles.map((t, i) => `${i + 1}. ${fmt(times[i]!)} - ${t}`)].join('\n');

    await page.keyboard.press('Control+i');
    await page.getByTestId('markers-text').fill(text);
    await expect(page.getByTestId('markers-summary')).toContainText('Tracklist: 12 markers, 1 line without a time skipped');
    await page.getByTestId('markers-import').click();
    await expect(page.getByTestId('markers-dialog')).toHaveCount(0);

    await expect(page.getByTestId('track-row')).toHaveCount(12);
    expect(await page.getByTestId('track-title').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value || e.textContent))).toEqual(titles);
    const starts = await uiStarts(page);
    const wav = await readWavInfo(source);
    expect(starts[0]).toBe(0);
    for (let i = 1; i < 12; i++) {
      expect(Math.abs(starts[i]! - Math.round(times[i]! * SR))).toBeLessThanOrEqual(0.005 * SR);
      expect(await isZeroCrossing(wav, starts[i]!)).toBe(true);
    }
    const projectPath = albumPath(join(tmp.dir, 'projects'), 'show 150s');
    await saveInApp(page);
    expect(await fileStarts(projectPath)).toEqual(starts);

    // One undo step takes the whole import back.
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('track-row')).toHaveCount(1);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});

test('Suggest splits: preview, accept, reject, accept all, undo', async () => {
  const tmp = await tempDir('sg e2e sug ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'gapped.wav');
    await makeGapped(source, { seconds: 120, period: 20, gap: 2 }); // gaps at 18–20, 38–40 … 98–100 s
    l = await launch(join(tmp.dir, 'projects'));
    const { page } = l;
    await openInApp(page, source);

    await page.keyboard.press('Control+g');
    await expect(page.getByTestId('suggest-preview')).toContainText('5 gaps found');
    await page.getByTestId('suggest-apply').click();
    await expect(page.getByTestId('suggestion-bar')).toContainText('5 suggested splits');

    // The first suggestion is selected; A accepts it and moves on, R rejects the next.
    await page.keyboard.press('a');
    await expect(page.getByTestId('track-row')).toHaveCount(2);
    await expect(page.getByTestId('suggestion-bar')).toContainText('4 suggested splits');
    await page.keyboard.press('r');
    await expect(page.getByTestId('suggestion-bar')).toContainText('3 suggested splits');
    await page.keyboard.press('Shift+A');
    await expect(page.getByTestId('suggestion-bar')).toHaveCount(0);
    await expect(page.getByTestId('track-row')).toHaveCount(5);

    const starts = await uiStarts(page);
    // Gaps 1, 3, 4, 5 (the second was rejected); each split falls inside its gap.
    for (const [i, gap] of [1, 3, 4, 5].entries()) {
      const t = starts[i + 1]! / SR;
      expect(t).toBeGreaterThanOrEqual(gap * 20 - 2);
      expect(t).toBeLessThanOrEqual(gap * 20);
    }

    // Undo accept-all, reject and accept.
    for (const n of [3, 4, 5]) {
      await page.keyboard.press('Control+z');
      await expect(page.getByTestId('suggestion-bar')).toContainText(`${n} suggested splits`);
    }
    await expect(page.getByTestId('track-row')).toHaveCount(1);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
