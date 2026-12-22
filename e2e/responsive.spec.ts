/**
 * Milestone 12: the window stays responsive while a long recording plays. Measured in the
 * real app: frame gaps, long tasks (the main thread blocked > 50 ms), the playhead time
 * advancing, and editing album details while it plays.
 */
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { makeShow } from '../tests/fixtures.js';
import { launch, openInApp, tempDir, type Launched } from './app.js';

interface Sample {
  frames: number[];
  longTasks: number[];
  times: string[];
}

/** Record frame gaps, long tasks and the shown time for `ms`. */
async function measure(page: Page, ms: number): Promise<Sample> {
  return page.evaluate(async (ms) => {
    const frames: number[] = [];
    const longTasks: number[] = [];
    const times: string[] = [];
    const obs = new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push(Math.round(e.duration))));
    obs.observe({ type: 'longtask', buffered: false });
    const el = document.querySelector('[data-testid="playhead-time"]');
    const end = performance.now() + ms;
    let last = performance.now();
    await new Promise<void>((done) => {
      const tick = (t: number) => {
        frames.push(t - last);
        last = t;
        if (el && times[times.length - 1] !== el.textContent) times.push(el.textContent ?? '');
        if (t < end) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    obs.disconnect();
    return { frames, longTasks, times };
  }, ms);
}

function report(name: string, s: Sample) {
  const sorted = [...s.frames].sort((a, b) => a - b);
  const p = (q: number) => Math.round(sorted[Math.floor(q * (sorted.length - 1))]!);
  const r = {
    frames: s.frames.length,
    p50: p(0.5),
    p95: p(0.95),
    max: p(1),
    longTasks: s.longTasks.length,
    longest: Math.max(0, ...s.longTasks),
    timeChanges: s.times.length,
  };
  console.log(name, JSON.stringify(r));
  return r;
}

test('stays responsive while a long recording plays', async () => {
  test.setTimeout(300_000);
  const tmp = await tempDir('sg responsive ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'show.wav');
    await makeShow(source, 1200, 44100);
    l = await launch(join(tmp.dir, 'projects'));
    const { page } = l;
    await openInApp(page, source);
    // A realistic project: 20 splits.
    for (let i = 1; i < 20; i++) {
      await page.evaluate((s) => (window as unknown as { __sgTest: { player: { seek: (s: number) => void } } }).__sgTest.player.seek(s), i * 60 * 44100);
      await page.keyboard.press('m');
    }
    await expect(page.getByTestId('track-row')).toHaveCount(20);
    await page.keyboard.press('Home');

    report('idle', await measure(page, 2000));
    await page.keyboard.press('Space');
    const playing = report('playing', await measure(page, 4000));

    // Edit the album artist while it plays: type, commit with Enter.
    const artist = page.getByTestId('album-artist');
    await artist.click();
    const typing = measure(page, 3000);
    await artist.pressSequentially('The Test Band', { delay: 60 });
    await artist.press('Enter');
    const editing = report('editing album artist', await typing);
    await expect(artist).toHaveValue('The Test Band');
    expect(await page.evaluate(() => (window as unknown as { __sgTest: { player: { playing: boolean } } }).__sgTest.player.playing)).toBe(true);

    // Zooming and scrolling with the wheel while it plays.
    const box = (await page.getByTestId('waveform').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const wheeling = measure(page, 3000);
    await page.keyboard.down('Control');
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 120);
    const wheel = report('zoom and scroll', await wheeling);

    // Down to single samples (raw audio drawn as a line), scrolling there.
    for (let i = 0; i < 24; i++) await page.keyboard.press('=');
    await page.waitForTimeout(500);
    const deepWheeling = measure(page, 2000);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 40);
    const deep = report('scroll at sample level', await deepWheeling);

    expect(playing.timeChanges).toBeGreaterThan(100);
    expect(wheel.p95).toBeLessThan(40);
    expect(deep.p95).toBeLessThan(40);
    expect(playing.p95).toBeLessThan(40);
    expect(playing.longest).toBeLessThan(100);
    expect(editing.longest).toBeLessThan(100);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
