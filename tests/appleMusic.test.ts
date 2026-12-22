import { access, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findWatchFolders, importToAppleMusic, WATCH_FOLDER_NAME } from '../src/core/appleMusic.js';
import { importCover } from '../src/core/cover.js';
import { makeCover, makeTempDir } from './fixtures.js';
import { ffmpegPath, run } from '../src/core/ffmpeg.js';

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** A stand-in for Apple Music: takes files from the watch folder; files with "bad" in the name go to Not Added. */
function fakeAppleMusic(watch: string, everyMs = 50): () => void {
  const take = async () => {
    let names: string[];
    try {
      names = (await readdir(watch, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
    } catch {
      return;
    }
    for (const n of names) {
      if (n.includes('bad')) {
        await mkdir(join(watch, 'Not Added'), { recursive: true });
        await rename(join(watch, n), join(watch, 'Not Added', n)).catch(() => {});
      } else await rm(join(watch, n), { force: true });
    }
  };
  const timer = setInterval(() => void take(), everyMs);
  return () => clearInterval(timer);
}

describe('Apple Music import', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  let music: string;
  let watch: string;
  let album: string;
  beforeEach(async () => {
    tmp = await makeTempDir();
    music = join(tmp.dir, 'Music');
    watch = join(music, 'Apple Music', 'Media', WATCH_FOLDER_NAME);
    album = join(tmp.dir, 'export', 'Band', 'Live');
    await mkdir(watch, { recursive: true });
    await mkdir(album, { recursive: true });
    for (const n of ['01 Intro.m4a', '02 Song.m4a', '03 bad.m4a']) await writeFile(join(album, n), `audio ${n}`);
  });
  afterEach(async () => {
    await tmp.cleanup();
  });

  it('finds the watch folder under Music, including a library carried over from iTunes', async () => {
    expect(await findWatchFolders(music)).toEqual([watch]);
    const itunes = join(tmp.dir, 'Music2', 'iTunes', 'iTunes Media');
    await mkdir(join(itunes, 'Automatically Add to Apple Music'), { recursive: true });
    await mkdir(join(itunes, 'Automatically Add to iTunes'), { recursive: true });
    expect(await findWatchFolders(join(tmp.dir, 'Music2'))).toEqual([join(itunes, 'Automatically Add to Apple Music')]);
    expect(await findWatchFolders(join(tmp.dir, 'nowhere'))).toEqual([]);
  });

  it('copies (never moves) files and reports what Apple Music took and rejected', async () => {
    const stop = fakeAppleMusic(watch);
    try {
      const files = ['01 Intro.m4a', '02 Song.m4a', '03 bad.m4a'].map((n) => join(album, n));
      const r = await importToAppleMusic(files, watch, { isRunning: async () => true, pollMs: 50, timeoutMs: 5000 });
      expect(r.status).toBe('partial');
      expect(r.added).toEqual(files.slice(0, 2));
      expect(r.rejected.map((x) => x.file)).toEqual([files[2]]);
      // The export folder keeps its copy.
      for (const f of files) expect(await exists(f)).toBe(true);
      // No staging folder is left behind.
      expect(await exists(join(watch, '..', '.songerator-staging'))).toBe(false);
    } finally {
      stop();
    }
  });

  it('leaves files waiting when Apple Music is not running, without name clashes', async () => {
    await writeFile(join(watch, '01 Intro.m4a'), 'someone else');
    const files = [join(album, '01 Intro.m4a')];
    const r = await importToAppleMusic(files, watch, { isRunning: async () => false });
    expect(r.status).toBe('pending');
    expect(r.message).toMatch(/next time it opens/);
    expect(await readFile(join(watch, '01 Intro.m4a'), 'utf8')).toBe('someone else');
    expect(await readFile(join(watch, '01 Intro (2).m4a'), 'utf8')).toBe('audio 01 Intro.m4a');
  });

  it('stops watching after the timeout', async () => {
    const r = await importToAppleMusic([join(album, '02 Song.m4a')], watch, { isRunning: async () => true, pollMs: 20, timeoutMs: 200 });
    expect(r.status).toBe('waiting');
    expect(r.waiting).toHaveLength(1);
  });
});

describe('cover art', () => {
  it('keeps JPEG as is and converts other images to JPEG, with content-based names', async () => {
    const tmp = await makeTempDir();
    try {
      const jpg = join(tmp.dir, 'front.jpeg');
      await makeCover(jpg);
      const a = await importCover(jpg, tmp.dir);
      expect(a).toMatch(/cover-[0-9a-f]{12}\.jpg$/);
      expect((await readFile(a)).equals(await readFile(jpg))).toBe(true);

      const bmp = join(tmp.dir, 'front.bmp');
      await run(ffmpegPath, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64', '-frames:v', '1', bmp]);
      const b = await importCover(bmp, tmp.dir);
      expect(b.endsWith('.jpg')).toBe(true);
      expect((await readFile(b)).subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));

      const txt = join(tmp.dir, 'notes.txt');
      await writeFile(txt, 'hello');
      await expect(importCover(txt, tmp.dir)).rejects.toThrow('not an image');
    } finally {
      await tmp.cleanup();
    }
  });
});
