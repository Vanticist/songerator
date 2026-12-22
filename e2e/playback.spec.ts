/** Playback through sg-media://, speed, boundary preview, and zooming down to single samples. */
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { makeSweep } from '../tests/fixtures.js';
import { launch, openInApp, tempDir, type Launched } from './app.js';

const SR = 48000;
const playhead = (l: Launched) => l.page.getByTestId('playhead-time').evaluate((e) => Number((e as HTMLElement).dataset.sample));

test('plays, previews a boundary, and zooms to single samples', async () => {
  const tmp = await tempDir('sg play ');
  let l: Launched | null = null;
  const errors: string[] = [];
  try {
    const source = join(tmp.dir, 'play.wav');
    await makeSweep(source, { seconds: 40 });
    l = await launch(join(tmp.dir, 'projects'));
    l.page.on('pageerror', (e) => errors.push(e.message));
    l.page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await openInApp(l.page, source);
    await l.page.waitForTimeout(1500); // let the muted audio warm-up finish

    // Space plays; the playhead advances in real time.
    await l.page.keyboard.press(' ');
    await l.page.waitForTimeout(1500);
    await l.page.keyboard.press('k');
    const pos = await playhead(l);
    expect(pos).toBeGreaterThan(0.8 * SR);
    expect(pos).toBeLessThan(3 * SR);

    // Double speed without changing pitch.
    await l.page.keyboard.press(']');
    await l.page.keyboard.press(']');
    await l.page.keyboard.press(']');
    expect(await l.page.evaluate(() => (window as unknown as { __sgTest: { player: { el: HTMLAudioElement } } }).__sgTest.player.el.playbackRate)).toBe(2);
    expect(await l.page.evaluate(() => (window as unknown as { __sgTest: { player: { el: HTMLAudioElement } } }).__sgTest.player.el.preservesPitch)).toBe(true);
    await l.page.keyboard.press('[');
    await l.page.keyboard.press('[');
    await l.page.keyboard.press('[');

    // P previews 3 s either side of the selected marker and stops by itself.
    await l.page.keyboard.press('Home');
    await l.page.keyboard.press('l');
    await l.page.keyboard.press('l');
    await l.page.keyboard.press('m'); // marker at ~10 s
    await expect(l.page.getByTestId('track-row')).toHaveCount(2);
    await l.page.keyboard.press('p');
    await expect.poll(() => playhead(l!), { timeout: 10_000 }).toBeGreaterThanOrEqual(12.9 * SR);
    await l.page.waitForTimeout(500);
    const stopped = await playhead(l);
    expect(Math.abs(stopped - 13 * SR)).toBeLessThan(0.05 * SR);

    // Zoom all the way in (30 steps of Ã—2): raw samples are fetched and drawn.
    for (let i = 0; i < 30; i++) await l.page.keyboard.press('+');
    await l.page.waitForTimeout(500);
    await l.page.keyboard.press('0');
    await l.page.waitForTimeout(200);
    expect(errors).toEqual([]);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
