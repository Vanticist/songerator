/**
 * AT-14 (milestone 14): panels resized by dragging keep their size after a restart; Shift+M
 * splits at the mouse; dragging the ruler scrubs, even over a split; ↓ jumps to the next split.
 */
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { makeSweep } from '../tests/fixtures.js';
import { launch, openInApp, tempDir, uiStarts, type Launched } from './app.js';

const SR = 48000;
const SECONDS = 60;
const TOTAL = SECONDS * SR;

const position = (page: Page) => page.evaluate(() => (window as unknown as { __sgTest: { player: { position: number } } }).__sgTest.player.position);

async function drag(page: Page, testId: string, dx: number, dy: number): Promise<void> {
  const box = (await page.getByTestId(testId).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

const height = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())!.height;
const width = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())!.width;

test('AT-14: resize panels and restart; split at the pointer; scrub on the ruler', async () => {
  const tmp = await tempDir('sg e2e timeline ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'set.wav');
    await makeSweep(source, { seconds: SECONDS });
    const projects = join(tmp.dir, 'projects');
    l = await launch(projects);
    let page = l.page;
    await openInApp(page, source);

    // Resize: the waveform 80 px taller, the album panel 100 px wider.
    const wave0 = await height(page, 'waveform-panel');
    const album0 = await width(page, 'album-panel-box');
    await drag(page, 'resize-waveform', 0, 80);
    await drag(page, 'resize-album', -100, 0);
    await expect.poll(() => height(page, 'waveform-panel')).toBeCloseTo(wave0 + 80, 0);
    await expect.poll(() => width(page, 'album-panel-box')).toBeCloseTo(album0 + 100, 0);

    // Shift+M splits where the mouse is, not at the playhead.
    const wave = (await page.getByTestId('waveform').boundingBox())!;
    const at = (fraction: number) => wave.x + fraction * wave.width;
    const midY = wave.y + wave.height / 2;
    await page.mouse.move(at(0.4), midY);
    await page.keyboard.press('Shift+M');
    await expect(page.getByTestId('track-row')).toHaveCount(2);
    const split = (await uiStarts(page))[1]!;
    const perPixel = TOTAL / wave.width;
    expect(Math.abs(split - 0.4 * TOTAL)).toBeLessThanOrEqual(2 * perPixel + 0.005 * SR);
    expect(await position(page)).toBe(0); // the playhead did not move

    // Dragging the ruler scrubs, starting right on the split: the split stays put.
    const rulerY = wave.y + 10;
    const splitX = wave.x + split / perPixel;
    await page.mouse.move(splitX, rulerY);
    await page.mouse.down();
    await page.mouse.move(at(0.6), rulerY, { steps: 6 });
    await page.mouse.move(at(0.75), rulerY, { steps: 6 });
    await page.mouse.up();
    expect(Math.abs((await position(page)) - 0.75 * TOTAL)).toBeLessThanOrEqual(2 * perPixel);
    expect((await uiStarts(page))[1]).toBe(split);

    // ↑ jumps back to the split, ↓ on to the end.
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => position(page)).toBe(split);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => position(page)).toBe(0);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => position(page)).toBe(split);

    // Restart: the sizes are remembered.
    await l.app.close();
    l = await launch(projects);
    page = l.page;
    await openInApp(page, source);
    await expect.poll(() => height(page, 'waveform-panel')).toBeCloseTo(wave0 + 80, 0);
    await expect.poll(() => width(page, 'album-panel-box')).toBeCloseTo(album0 + 100, 0);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
