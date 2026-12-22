/** AT-06: add 20 markers, undo 20 times, redo 20 times; state matches after each step and the file matches the UI. */
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeSweep } from '../tests/fixtures.js';
import { albumPath, fileStarts, launch, openInApp, saveInApp, tempDir, uiStarts, type Launched } from './app.js';

const SR = 48000;

test('AT-06: 20 markers, undo ×20, redo ×20', async () => {
  const tmp = await tempDir('sg e2e tést ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'show 120s.wav');
    await makeSweep(source, { seconds: 120 });
    l = await launch(join(tmp.dir, 'projects'));
    const { page } = l;
    await openInApp(page, source);
    const projectPath = albumPath(join(tmp.dir, 'projects'), 'show 120s');

    const states: number[][] = [await uiStarts(page)];
    expect(states[0]).toEqual([0]);

    // Add 20 markers, 5 s apart (L moves the playhead forward 5 s, M adds a marker).
    for (let i = 1; i <= 20; i++) {
      await page.keyboard.press('l');
      await page.keyboard.press('m');
      await expect(page.getByTestId('track-row')).toHaveCount(i + 1);
      const ui = await uiStarts(page);
      // The new marker is snapped to within 5 ms of i×5 s.
      expect(Math.abs(ui[i]! - i * 5 * SR)).toBeLessThanOrEqual(0.005 * SR);
      await saveInApp(page);
      expect(await fileStarts(projectPath)).toEqual(ui);
      states.push(ui);
    }

    // Undo 20 times: each step goes back exactly one state.
    for (let i = 19; i >= 0; i--) {
      await page.keyboard.press('Control+z');
      await expect(page.getByTestId('track-row')).toHaveCount(i + 1);
      expect(await uiStarts(page)).toEqual(states[i]);
      await saveInApp(page);
      expect(await fileStarts(projectPath)).toEqual(states[i]);
    }
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();

    // Redo 20 times.
    for (let i = 1; i <= 20; i++) {
      await page.keyboard.press('Control+y');
      await expect(page.getByTestId('track-row')).toHaveCount(i + 1);
      expect(await uiStarts(page)).toEqual(states[i]);
      await saveInApp(page);
      expect(await fileStarts(projectPath)).toEqual(states[i]);
    }
    await expect(page.getByRole('button', { name: 'Redo' })).toBeDisabled();
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});

test('edit a title, exclude a track, delete and nudge a marker', async () => {
  const tmp = await tempDir('sg e2e ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'set.wav');
    await makeSweep(source, { seconds: 30 });
    l = await launch(join(tmp.dir, 'projects'));
    const { page } = l;
    await openInApp(page, source);
    const projectPath = albumPath(join(tmp.dir, 'projects'), 'set');

    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('l');
      await page.keyboard.press('m');
    }
    await expect(page.getByTestId('track-row')).toHaveCount(3);

    // Rename track 2 via Enter on the selected marker.
    await page.keyboard.press('Shift+Tab'); // select marker 2 (at ~5 s)
    await page.keyboard.press('Enter');
    await page.keyboard.type('Café Song');
    await page.keyboard.press('Enter');
    await saveInApp(page);
    expect(JSON.parse(await readFile(projectPath, 'utf8')).markers[1].title).toBe('Café Song');

    // Nudge marker 2 right by 10 ms (no snapping on nudge).
    const before = (await uiStarts(page))[1]!;
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await uiStarts(page))[1]).toBe(before + 480);

    // X excludes it; the track number disappears.
    await page.keyboard.press('x');
    await expect(page.getByTestId('track-number').nth(1)).toHaveText('–');

    // Backspace deletes it; marker 1 can never be deleted.
    await page.keyboard.press('Backspace');
    await expect(page.getByTestId('track-row')).toHaveCount(2);
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Backspace');
    await expect(page.getByTestId('track-row')).toHaveCount(2);

    // Markers closer than 1 s are refused with a message.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    await page.keyboard.press('l');
    await page.keyboard.press('m');
    await expect(page.getByTestId('track-row')).toHaveCount(3);
    await page.evaluate(() => (window as unknown as { __sgTest: { player: { seek(s: number): void } } }).__sgTest.player.seek(5.5 * 48000));
    await page.keyboard.press('m');
    await expect(page.getByTestId('toast')).toContainText('closer than 1 second');
    await saveInApp(page);
    expect(await fileStarts(projectPath)).toHaveLength(3);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
