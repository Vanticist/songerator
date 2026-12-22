/**
 * Jam mode end to end with the real beat and chord models (downloaded once into %TEMP% by
 * tests/jam.test.ts): analyse in the worker process (with the graphics-card test), then play
 * along: the grid shows the progression and the current chord follows the playhead.
 */
import { expect, test } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolStore } from '../src/core/tools.js';
import { makeBand } from '../tests/fixtures.js';
import { launch, openInApp, tempDir, type Launched } from './app.js';

const TOOLS = join(tmpdir(), 'songerator-test-tools');

/**
 * Without the models, Jam and Stems ask to download them. The panels are short, so the request
 * used to be cut off below them with no reachable Download button; it is a dialog now.
 */
test('asks to download the Jam and Stems models, with a button that can be clicked', async () => {
  const tmp = await tempDir('sg jam consent ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'band.wav');
    await makeBand(source, { bars: 4, lead: 1 });
    const empty = join(tmp.dir, 'tools');
    await mkdir(empty);
    l = await launch(join(tmp.dir, 'projects'), { SG_TOOLS_DIR: empty });
    const { page } = l;
    await openInApp(page, source);

    for (const [key, start, model] of [
      ['Control+J', 'jam-analyse', 'chord'],
      ['Control+T', 'stems-separate', 'Demucs'],
    ] as const) {
      await page.keyboard.press(key);
      await page.getByTestId(start).click();
      await expect(page.getByTestId('tool-consent')).toContainText(new RegExp(model, 'i'));
      // trial: Playwright checks the button is on screen and nothing covers it, without downloading.
      await page.getByTestId('tool-download').click({ trial: true, timeout: 5_000 });
      await page.getByTestId('tool-consent').getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByTestId('tool-consent')).toHaveCount(0);
      await page.keyboard.press(key);
    }
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});

test('find chords and beats, then play along', async () => {
  test.setTimeout(300_000);
  const store = new ToolStore(TOOLS);
  for (const id of ['beat-model', 'chord-model'] as const) if (!(await store.path(id))) await store.install(id);
  const tmp = await tempDir('sg jam ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'band.wav');
    await makeBand(source, { bars: 16, lead: 1 });
    l = await launch(join(tmp.dir, 'projects'), { SG_TOOLS_DIR: TOOLS });
    const { page } = l;
    await openInApp(page, source);

    await page.keyboard.press('Control+J');
    await expect(page.getByTestId('jam-panel')).toBeVisible();
    await page.getByTestId('jam-analyse').click();
    await expect(page.getByText('4/4')).toBeVisible({ timeout: 240_000 });
    await expect(page.getByText(/1[12]\d BPM/)).toBeVisible();
    const grid = page.getByTestId('jam-panel');
    for (const c of ['C', 'G', 'Am', 'F']) await expect(grid.getByRole('button', { name: c, exact: true }).first()).toBeVisible();

    // Clicking a beat on the strip seeks there; the big chord shows the chord at the playhead.
    await grid.getByRole('button', { name: 'Am', exact: true }).first().click();
    await expect(page.getByTestId('jam-chord')).toHaveText('Am');

    // Transposing up 2 semitones: Am → Bm.
    await grid.getByRole('button', { name: 'Transpose up' }).click();
    await grid.getByRole('button', { name: 'Transpose up' }).click();
    await expect(page.getByTestId('jam-chord')).toHaveText('Bm');

    // The chooser marks the song done; nothing is left to analyse.
    await page.getByTestId('jam-choose').click();
    await expect(page.getByTestId('jam-chooser')).toContainText('✓ done');
    await expect(page.getByTestId('jam-chooser-start')).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.getByTestId('jam-chooser').getByRole('button', { name: 'Cancel' }).click();

    // AT-16: "this is 1" on a beat the model counted as 3: bars move there, and stay after reopening.
    type JamApi = { api: { getJam(): Promise<{ pieces: { beats: number[]; downbeats: number[]; downbeatAnchor?: number }[] } | null> } };
    const jam = (await page.evaluate(() => (window as unknown as JamApi).api.getJam()))!;
    const p0 = jam.pieces[0]!;
    const d0 = p0.beats.indexOf(p0.downbeats[1]!);
    const three = p0.beats[d0 + 2]!;
    const seekTo = (t: number) =>
      page.evaluate((s) => (window as unknown as { __sgTest: { player: { seek(n: number): void } } }).__sgTest.player.seek(Math.round(s * 44100)), t);
    await seekTo(three + 0.05);
    await expect(page.getByTestId('jam-beats')).toHaveAttribute('data-beat', '3');
    await page.keyboard.press('1');
    await expect(page.getByTestId('jam-beats')).toHaveAttribute('data-beat', '1');
    await seekTo(p0.beats[d0 + 6]! + 0.05); // four beats on: the next "one"
    await expect(page.getByTestId('jam-beats')).toHaveAttribute('data-beat', '1');
    await openInApp(page, source);
    await page.keyboard.press('Control+J');
    await seekTo(three + 0.05);
    await expect(page.getByTestId('jam-beats')).toHaveAttribute('data-beat', '1');

    // The device test ran once and was remembered (which device wins depends on the computer).
    const devices = JSON.parse(await readFile(join(tmp.dir, 'userdata', 'jam-devices.json'), 'utf8')) as { models: Record<string, unknown> };
    console.log('Jam devices:', JSON.stringify(devices.models));
    expect(Object.keys(devices.models).sort()).toEqual(['beat-this-final0', 'lv-chordia']);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
