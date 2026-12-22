/**
 * Stems end to end with the real HT-Demucs model (downloaded once into %TEMP% by
 * tests/stems.test.ts): separate one song in the worker, mute an instrument (the song then
 * plays from its stems; the next, unseparated song from the recording), export, delete.
 */
import { expect, test } from '@playwright/test';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probe } from '../src/core/ffmpeg.js';
import { ToolStore } from '../src/core/tools.js';
import type { Api } from '../src/shared/api.js';
import { makeBand } from '../tests/fixtures.js';
import { launch, openInApp, tempDir, type Launched } from './app.js';

const TOOLS = join(tmpdir(), 'songerator-test-tools');
type TestWindow = { api: Api; __sgTest: { player: { seek(s: number): void; play(): void; pause(): void; playingStems: boolean; position: number } } };

test('separate a song, mute its drums, export the stems', async () => {
  test.setTimeout(400_000);
  const store = new ToolStore(TOOLS);
  if (!(await store.path('stem-model'))) await store.install('stem-model');
  const tmp = await tempDir('sg stems ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'band.wav');
    await makeBand(source, { bars: 8 }); // 17 s at 44.1 kHz
    l = await launch(join(tmp.dir, 'projects'), { SG_TOOLS_DIR: TOOLS });
    const { page } = l;
    await openInApp(page, source);
    await page.evaluate(async () => {
      const w = window as unknown as TestWindow;
      await w.api.addMarker(44100 * 8);
      const s = await w.api.getState();
      await w.api.updateMarker(s!.project.markers[0]!.id, { title: 'First Song' });
      await w.api.updateAlbum({ title: 'Test Show', albumArtist: 'The Test Band' });
    });

    await page.keyboard.press('Control+T');
    const panel = page.getByTestId('stems-panel');
    await expect(panel).toBeVisible();
    await page.getByTestId('stems-choose').click();
    await expect(page.getByTestId('stems-chooser')).toContainText('of disk space');
    await page.getByTestId('stems-chooser').getByRole('button', { name: 'Cancel' }).click();
    await page.getByTestId('stems-separate').click();
    await expect(page.getByTestId('mixer')).toBeVisible({ timeout: 300_000 });

    // Untouched mixer: the original recording plays.
    const playing = () => page.evaluate(() => (window as unknown as TestWindow).__sgTest.player.playingStems);
    expect(await playing()).toBe(false);
    await page.getByTestId('mute-drums').click();
    await expect.poll(playing).toBe(true);
    await expect(panel.getByTestId('stems-playing')).toHaveText('playing the stems');

    // Playing across into song 2 (not separated) switches back to the recording.
    await page.evaluate(() => {
      const p = (window as unknown as TestWindow).__sgTest.player;
      p.seek(44100 * 7.5);
      p.play();
    });
    await expect.poll(playing, { timeout: 5000 }).toBe(false);
    const pos = await page.evaluate(() => (window as unknown as TestWindow).__sgTest.player.position);
    expect(pos).toBeGreaterThan(44100 * 8);
    await page.evaluate(() => (window as unknown as TestWindow).__sgTest.player.pause());

    // Export song 1: six stems and the mix without drums, as ALAC.
    await page.evaluate(() => (window as unknown as TestWindow).__sgTest.player.seek(44100 * 2));
    await page.getByTestId('stems-export').click();
    await expect(page.getByText(/Exported 7 files/)).toBeVisible({ timeout: 60_000 });
    const dir = join(tmp.dir, 'exports', 'The Test Band', 'Test Show', 'Stems', '01 First Song');
    const files = (await readdir(dir)).sort();
    expect(files).toEqual(['Bass.m4a', 'Drums.m4a', 'First Song (mix).m4a', 'Guitar.m4a', 'Keys.m4a', 'Other.m4a', 'Vocals.m4a']);
    const info = await probe(join(dir, 'Drums.m4a'));
    expect(info.codec).toBe('alac');
    expect(info.channels).toBe(2);

    // Deleting frees the space and returns to the original.
    await panel.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByTestId('mixer')).toHaveCount(0);
    await expect.poll(playing).toBe(false);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
