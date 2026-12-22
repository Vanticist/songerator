/**
 * AT-05 (@perf): open a 3-hour WAV → waveform visible in under 10 s; reopen in under 2 s.
 * The 3-hour WAV (~2 GB) is generated once and kept in the temp folder between runs.
 * Run with: npm run test:perf
 */
import { expect, test } from '@playwright/test';
import { access, stat } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath, run } from '../src/core/ffmpeg.js';
import { albumPath, launch, openInApp, saveInApp, tempDir, type Launched } from './app.js';

const HOURS = 3;
const SECONDS = HOURS * 3600;

async function threeHourWav(): Promise<string> {
  const dir = join(tmpdir(), 'songerator-perf');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `concert ${HOURS}h.wav`);
  try {
    await access(path);
    if ((await stat(path)).size > SECONDS * 48000 * 4) return path;
  } catch {
    /* generate */
  }
  // A tone that changes every few seconds plus noise, so the waveform is not flat.
  await run(ffmpegPath, [
    '-hide_banner',
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=220:beep_factor=3:sample_rate=48000:duration=${SECONDS}`,
    '-f',
    'lavfi',
    '-i',
    `anoisesrc=color=pink:amplitude=0.1:sample_rate=48000:duration=${SECONDS}`,
    '-filter_complex',
    '[0][1]amix=inputs=2:normalize=0,volume=0.7,aformat=channel_layouts=stereo',
    '-c:a',
    'pcm_s16le',
    path,
  ]);
  return path;
}

test('AT-05 @perf: 3-hour WAV opens in < 10 s, reopens in < 2 s', async () => {
  test.setTimeout(30 * 60_000);
  const source = await threeHourWav();
  const tmp = await tempDir('sg perf ');
  let l: Launched | null = null;
  try {
    const projects = join(tmp.dir, 'projects');

    // First open: probe + one read of 2 GB for peaks and hash.
    l = await launch(projects);
    const t0 = Date.now();
    await openInApp(l.page, source);
    const firstOpen = (Date.now() - t0) / 1000;
    await saveInApp(l.page);
    await l.app.close();
    l = null;

    // Reopen the saved album in a fresh app.
    const projectPath = albumPath(projects, `concert ${HOURS}h`);
    l = await launch(projects);
    const t1 = Date.now();
    await openInApp(l.page, projectPath);
    const reopen = (Date.now() - t1) / 1000;

    console.log(`AT-05: first open ${firstOpen.toFixed(2)} s, reopen ${reopen.toFixed(2)} s`);
    test.info().annotations.push({ type: 'timing', description: `first open ${firstOpen.toFixed(2)} s, reopen ${reopen.toFixed(2)} s` });
    expect(firstOpen).toBeLessThan(10);
    expect(reopen).toBeLessThan(2);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});

test('NFR-07 @perf: export a 2-hour, 20-track album (verified) in < 60 s', async () => {
  test.setTimeout(30 * 60_000);
  const { openSource } = await import('../src/core/open.js');
  const { addMarker, updateMarker } = await import('../src/core/project.js');
  const { exportAlbum } = await import('../src/core/exporter.js');
  const source = await threeHourWav();
  const tmp = await tempDir('sg nfr07 ');
  try {
    let { project } = await openSource(source, join(tmp.dir, 'cache'), { title: 'Perf', albumArtist: 'Band' });
    const sr = project.source.sampleRate;
    // 20 tracks of 6 minutes = 2 hours, then the last hour excluded.
    for (let i = 1; i <= 20; i++) project = addMarker(project, { sample: i * 360 * sr });
    project = updateMarker(project, project.markers[20]!.id, { excluded: true });
    const t0 = Date.now();
    const r = await exportAlbum(project, join(tmp.dir, 'out'));
    const seconds = (Date.now() - t0) / 1000;
    console.log(`NFR-07: exported and verified ${r.files.length} tracks (2 h) in ${seconds.toFixed(1)} s`);
    expect(r.files).toHaveLength(20);
    expect(r.verification?.ok).toBe(true);
    expect(r.verification?.decodedTotal).toBe(7200 * sr);
    expect(seconds).toBeLessThan(60);
  } finally {
    await tmp.cleanup();
  }
});
