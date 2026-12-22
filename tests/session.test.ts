import { copyFile, mkdir, readdir, readFile, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { History } from '../src/core/history.js';
import { readPeaks, scanWav } from '../src/core/peaks.js';
import { Session } from '../src/core/session.js';
import { isZeroCrossing } from '../src/core/snap.js';
import { readWavInfo } from '../src/core/wav.js';
import { openSource } from '../src/core/open.js';
import { saveProject } from '../src/core/project.js';
import { makeCover, makeMp3, makeSweep, makeTempDir, openAlbum } from './fixtures.js';

const SR = 48000;

describe('History', () => {
  it('undoes and redoes, and a new edit clears redo', () => {
    const h = new History(0);
    h.push(1, 'a');
    h.push(2, 'b');
    expect(h.undo()).toBe(1);
    expect(h.undo()).toBe(0);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBe(1);
    h.push(5, 'c');
    expect(h.canRedo).toBe(false);
    expect(h.state).toBe(5);
  });
});

describe('Session', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  let wav: string;
  let lib: string;
  beforeAll(async () => {
    tmp = await makeTempDir();
    wav = join(tmp.dir, 'show.wav');
    lib = join(tmp.dir, 'library');
    await makeSweep(wav, { seconds: 30 });
  });
  afterAll(async () => {
    await tmp?.cleanup();
  });

  it('uses a PCM WAV source directly as its cache, builds correct peaks, and writes no album file', async () => {
    const s = await Session.openRecording(wav, { library: lib });
    expect(s.wav.path).toBe(wav);
    expect(s.project.cache.wav).toBe(wav);
    expect(s.project.cache.peaks).toBe(join(lib, s.fingerprint, 'peaks.bin'));
    expect(s.peaks.totalSamples).toBe(30 * SR);
    expect(s.peaks.data.length).toBe(Math.ceil((30 * SR) / 256) * 2);
    // The sweep has amplitude 0.5: peaks are about ±16384.
    const max = Math.max(...s.peaks.data);
    expect(max).toBeGreaterThan(16000);
    expect(max).toBeLessThanOrEqual(16384);
    const onDisk = await readPeaks(s.project.cache.peaks);
    expect(Buffer.from(onDisk.data.buffer).equals(Buffer.from(s.peaks.data.buffer))).toBe(true);
    // Listening: not an album, nothing to save.
    expect(s.state).toMatchObject({ isAlbum: false, dirty: false, projectPath: null });
    await s.close();
    expect((await readdir(tmp.dir)).filter((f) => f.endsWith('.sgtr'))).toEqual([]);
  });

  it('decodes a compressed source once; reopening it, or a copy elsewhere, reads no audio (AT-13)', async () => {
    const mp3 = join(tmp.dir, 'show.mp3');
    await makeMp3(wav, mp3);
    const a = await Session.openRecording(mp3, { library: lib });
    expect(a.wav.path).not.toBe(mp3);
    await a.close();

    const phases: string[] = [];
    const b = await Session.openRecording(mp3, { library: lib, onProgress: (p) => phases.push(p.phase) });
    expect(phases).toEqual(['done']); // fast path: no probe, decode or scan
    await b.close();

    // A copy in another folder, with another modified time, finds the same cached data.
    await mkdir(join(tmp.dir, 'elsewhere'));
    const copy = join(tmp.dir, 'elsewhere', 'renamed.mp3');
    await copyFile(mp3, copy);
    await utimes(copy, new Date(2020, 0, 1), new Date(2020, 0, 1));
    const c = await Session.openRecording(copy, { library: lib, onProgress: (p) => phases.push(p.phase) });
    expect(phases).toEqual(['done', 'done']);
    expect(c.fingerprint).toBe(b.fingerprint);
    await c.close();
  });

  it('snaps added markers, nudges without snapping, and undo/redo restores exact states', async () => {
    const s = await openAlbum(wav, join(tmp.dir, 'p3'));
    const { marker } = await s.markers.add(10 * SR + 7);
    expect(await isZeroCrossing(s.wav, marker.sample)).toBe(true);
    expect(Math.abs(marker.sample - (10 * SR + 7))).toBeLessThanOrEqual(240);

    s.markers.nudge(marker.id, 48);
    expect(s.project.markers[1]!.sample).toBe(marker.sample + 48);

    s.markers.update(marker.id, { title: 'Song' });
    const snapshot = s.project;
    s.undo();
    s.undo();
    expect(s.project.markers[1]!.sample).toBe(marker.sample);
    expect(s.project.markers[1]!.title).toBe('');
    s.redo();
    s.redo();
    expect(s.project.markers).toEqual(snapshot.markers);

    // Settings changes are not undo steps and survive undo.
    s.setSettings({ snapToZeroCrossing: false });
    s.undo();
    expect(s.project.settings.snapToZeroCrossing).toBe(false);
    await s.close();
  });

  it('refuses edits that break the invariants and leaves the state untouched', async () => {
    const s = await openAlbum(wav, join(tmp.dir, 'p4'));
    await s.markers.add(10 * SR);
    const before = s.state.revision;
    await expect(s.markers.add(10.5 * SR)).rejects.toThrow('closer than 1 second');
    expect(() => s.markers.remove('m1')).toThrow();
    expect(s.state.revision).toBe(before);
    await s.close();
  });

  it('saves an album only when asked, as a small .sgtr with its cover, and knows when work is unsaved (AT-12)', async () => {
    const dir = join(tmp.dir, 'p5');
    const s = await Session.openRecording(wav, { library: join(dir, 'library') });
    s.makeAlbum({ title: 'Live', albumArtist: 'Band' });
    expect(s.state).toMatchObject({ isAlbum: true, dirty: true, projectPath: null });
    expect(s.state.suggestedPath).toBe(join(tmp.dir, 'show.sgtr'));
    await expect(s.save()).rejects.toThrow(/Save As/);
    await s.markers.add(5 * SR, 'user', 'Two');
    const cover = join(dir, 'cover.png');
    await makeCover(cover);
    await s.album.setCover(cover);
    expect(s.project.album.coverArt!.startsWith(join(dir, 'library'))).toBe(true);

    await s.saveAs(join(dir, 'Live')); // the extension is added
    const file = join(dir, 'Live.sgtr');
    expect(s.state).toMatchObject({ projectPath: file, dirty: false });
    expect((await stat(file)).size).toBeLessThan(1 << 20);
    const json = JSON.parse(await readFile(file, 'utf8'));
    expect(json).toMatchObject({ format: 'songerator-album', version: 2, album: { title: 'Live', cover: { type: 'image/png' } } });
    expect(json.cache).toBeUndefined();

    // An edit makes it dirty; undoing back to the saved state makes it clean again.
    s.markers.update(s.project.markers[1]!.id, { title: 'Second' });
    expect(s.dirty).toBe(true);
    s.undo();
    expect(s.dirty).toBe(false);
    s.markers.update(s.project.markers[1]!.id, { title: 'Second' });
    await s.save();
    await s.close();

    // Reopening restores the work; the cover comes back from the file.
    const again = await Session.openProject(file, { library: join(dir, 'library2') });
    expect(again.state).toMatchObject({ isAlbum: true, dirty: false, projectPath: file });
    expect(again.project.markers.map((m) => m.title)).toEqual(['', 'Second']);
    expect(again.project.album.title).toBe('Live');
    expect(await readFile(again.project.album.coverArt!)).toEqual(await readFile(cover));
    await again.close();

    // Listening to the recording shows the album's song names, with nothing to save.
    const listen = await Session.openRecording(wav, { library: join(dir, 'library') });
    expect(listen.state).toMatchObject({ isAlbum: false, dirty: false });
    expect(listen.project.markers.map((m) => m.title)).toEqual(['', 'Second']);
    await listen.close();
  });

  it('keeps a crash-recovery copy of unsaved work, removed on save, that reopens unsaved', async () => {
    const dir = join(tmp.dir, 'p6');
    const recoveryDir = join(dir, 'recovery');
    const s = await openAlbum(wav, dir);
    const r = await Session.openRecording(wav, { library: join(dir, 'library'), recoveryDir });
    r.makeAlbum({ title: 'Crashy' });
    await r.markers.add(12 * SR);
    await r.writeRecovery();
    const copies = await readdir(recoveryDir);
    expect(copies).toHaveLength(1);

    // As after a crash: the copy reopens as the unsaved album it was.
    const back = await Session.openProject(join(recoveryDir, copies[0]!), { library: join(dir, 'library') });
    expect(back.state).toMatchObject({ isAlbum: true, dirty: true, projectPath: null });
    expect(back.project.markers).toHaveLength(2);
    await back.close();

    await r.saveAs(join(dir, 'Crashy'));
    expect(await readdir(recoveryDir)).toEqual([]);
    await r.close();
    await s.close();
  });

  it('opens a project from before .sgtr, moving its cache into the library, and saves it as .sgtr', async () => {
    const dir = join(tmp.dir, 'p7');
    const src = join(tmp.dir, 'old.mp3');
    await makeMp3(wav, src);
    const { project } = await openSource(src, join(dir, 'cache'), { title: 'Old' });
    const legacy = join(dir, 'old.csproj.json');
    await saveProject(
      { ...project, markers: [...project.markers, { id: 'm2', sample: 10 * SR, title: 'B', artist: null, excluded: false, origin: 'user' }] },
      legacy,
    );

    const phases: string[] = [];
    const s = await Session.openProject(legacy, { library: join(dir, 'library'), onProgress: (p) => phases.push(p.phase) });
    expect(phases).toEqual(['done']); // the old cache was moved, not rebuilt
    expect(await stat(join(dir, 'cache')).catch(() => null)).toBeNull();
    expect(s.state).toMatchObject({ isAlbum: true, dirty: false, projectPath: null, suggestedPath: join(dir, 'old.sgtr') });
    expect(s.project.markers.map((m) => m.title)).toEqual(['', 'B']);
    await s.saveAs(s.state.suggestedPath!);
    expect(JSON.parse(await readFile(join(dir, 'old.sgtr'), 'utf8')).markers).toHaveLength(2);
    await s.close();
  });

  it('detects a changed source when reopening an album', async () => {
    const src = join(tmp.dir, 'changing.wav');
    await makeSweep(src, { seconds: 5 });
    const s = await openAlbum(src, join(tmp.dir, 'p8'));
    await s.saveAs(join(tmp.dir, 'p8', 'changing'));
    const path = s.state.projectPath!;
    await s.close();
    await makeSweep(src, { seconds: 6 });
    await expect(Session.openProject(path, { library: join(tmp.dir, 'p8', 'library') })).rejects.toThrow('has changed');
  });

  it('builds 24-bit peaks in the 16-bit range', async () => {
    const src = join(tmp.dir, 's24.wav');
    await makeSweep(src, { seconds: 3, codec: 'pcm_s24le' });
    const { peaks } = await scanWav(await readWavInfo(src));
    const max = Math.max(...peaks.data);
    expect(max).toBeGreaterThan(16000);
    expect(max).toBeLessThanOrEqual(16384);
  });
});
