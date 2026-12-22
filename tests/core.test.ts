import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildExportPlan } from '../src/core/exportPlan.js';
import { ExportError, exportAlbum } from '../src/core/exporter.js';
import { probe } from '../src/core/ffmpeg.js';
import { readItunesTags } from '../src/core/mp4.js';
import { sanitizeName, truncateName } from '../src/core/paths.js';
import { addMarker, createProject, getSegments, moveMarker, ProjectInvariantError, removeMarker, updateMarker, type Project } from '../src/core/project.js';
import { snapToZeroCrossing } from '../src/core/snap.js';
import { splitSource } from '../src/core/split.js';
import { parseTime } from '../src/core/time.js';
import { readFrames, readWavInfo } from '../src/core/wav.js';
import { makeCover, makeSweep, makeTempDir, openAlbum } from './fixtures.js';

const SR = 48000;

function testProject(totalSamples = 60 * SR): Project {
  return createProject(
    { path: 'C:/x/show.wav', sha256: '', sampleRate: SR, channels: 2, bitDepth: 16, totalSamples },
    { wav: 'C:/x/cache/source.wav', peaks: 'C:/x/cache/peaks.json', analysis: 'C:/x/cache/analysis.json' },
    { title: 'Live', albumArtist: 'Band' },
  );
}

describe('project invariants', () => {
  it('starts with one marker at sample 0', () => {
    const p = testProject();
    expect(p.markers.map((m) => m.sample)).toEqual([0]);
    expect(getSegments(p)).toEqual([expect.objectContaining({ start: 0, end: 60 * SR })]);
  });

  it('keeps markers sorted and derives contiguous segments', () => {
    let p = testProject();
    p = addMarker(p, { sample: 30 * SR });
    p = addMarker(p, { sample: 10 * SR });
    expect(p.markers.map((m) => m.sample)).toEqual([0, 10 * SR, 30 * SR]);
    const segs = getSegments(p);
    expect(segs.map((s) => [s.start, s.end])).toEqual([
      [0, 10 * SR],
      [10 * SR, 30 * SR],
      [30 * SR, 60 * SR],
    ]);
  });

  it('rejects markers closer than 1 second, duplicates, and markers outside the file', () => {
    const p = addMarker(testProject(), { sample: 10 * SR });
    expect(() => addMarker(p, { sample: 10 * SR + SR - 1 })).toThrow(ProjectInvariantError);
    expect(() => addMarker(p, { sample: 10 * SR })).toThrow(ProjectInvariantError);
    expect(() => addMarker(p, { sample: 60 * SR })).toThrow(ProjectInvariantError);
    expect(() => addMarker(p, { sample: 1.5 })).toThrow(ProjectInvariantError);
    expect(addMarker(p, { sample: 11 * SR }).markers).toHaveLength(3); // exactly 1 s is allowed
  });

  it('never moves or removes the first marker, and does not mutate the old state', () => {
    const p = addMarker(testProject(), { sample: 10 * SR });
    expect(() => moveMarker(p, 'm1', 5)).toThrow(ProjectInvariantError);
    expect(() => removeMarker(p, 'm1')).toThrow(ProjectInvariantError);
    const moved = moveMarker(p, 'm2', 12 * SR);
    expect(p.markers[1]!.sample).toBe(10 * SR);
    expect(moved.markers[1]!.sample).toBe(12 * SR);
    expect(removeMarker(moved, 'm2').markers).toHaveLength(1);
  });
});

describe('export plan', () => {
  it('fades only at album edges and around excluded segments', () => {
    let p = testProject();
    for (const s of [10, 20, 30, 40]) p = addMarker(p, { sample: s * SR });
    p = updateMarker(p, p.markers[2]!.id, { excluded: true }); // 20..30 s
    const plan = buildExportPlan(p, 'C:/out');
    expect(plan.tracks.map((t) => [t.start / SR, t.fadeIn, t.fadeOut])).toEqual([
      [0, true, false],
      [10, false, true],
      [30, true, false],
      [40, false, true],
    ]);
    expect(plan.fadeSamples).toBe(480);
    expect(plan.totalSamples).toBe(50 * SR);
    expect(plan.tracks.map((t) => t.trackNumber + '/' + t.trackTotal)).toEqual(['1/4', '2/4', '3/4', '4/4']);
  });

  it('builds Windows-safe names under 260 characters', () => {
    let p = testProject();
    p = updateMarker(p, 'm1', { title: 'Up/Down: "Live"?  ' + 'x'.repeat(400) });
    p = { ...p, album: { ...p.album, albumArtist: 'A<B>C', title: 'Album...' } };
    const plan = buildExportPlan(p, 'C:/out');
    const t = plan.tracks[0]!;
    expect(t.path.length).toBeLessThanOrEqual(259);
    expect(t.fileName.startsWith('01 Up-Down- -Live')).toBe(true);
    expect(plan.albumDir.endsWith(join('A-B-C', 'Album'))).toBe(true);
  });
});

describe('names and times', () => {
  it('sanitizes file names', () => {
    expect(sanitizeName('a\\b/c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j');
    expect(sanitizeName('Song. . ')).toBe('Song');
    expect(sanitizeName('   ')).toBe('Untitled');
    expect(sanitizeName('CON')).toBe('CON_');
    expect(sanitizeName('Café 日本')).toBe('Café 日本');
    expect(truncateName('ab😀cd', 3)).toBe('ab');
  });

  it('parses times', () => {
    expect(parseTime('10.0')).toBe(10);
    expect(parseTime('33.3')).toBeCloseTo(33.3);
    expect(parseTime('4:32')).toBe(272);
    expect(parseTime('1:02:03.5')).toBe(3723.5);
    expect(() => parseTime('4:75')).toThrow();
    expect(() => parseTime('abc')).toThrow();
  });
});

describe('with audio files', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  beforeAll(async () => {
    tmp = await makeTempDir();
  });
  afterAll(async () => {
    await tmp?.cleanup();
  });

  it('parses WAV headers with extra chunks before data', async () => {
    const path = join(tmp.dir, 'extra chunks.wav');
    const frames = 1000;
    const pcm = Buffer.alloc(frames * 4);
    for (let i = 0; i < frames; i++) {
      pcm.writeInt16LE(i, i * 4);
      pcm.writeInt16LE(-i, i * 4 + 2);
    }
    const fmt = Buffer.alloc(24);
    fmt.write('fmt ', 0, 'ascii');
    fmt.writeUInt32LE(16, 4);
    fmt.writeUInt16LE(1, 8);
    fmt.writeUInt16LE(2, 10);
    fmt.writeUInt32LE(SR, 12);
    fmt.writeUInt32LE(SR * 4, 16);
    fmt.writeUInt16LE(4, 20);
    fmt.writeUInt16LE(16, 22);
    const list = Buffer.concat([Buffer.from('LIST'), Buffer.from([5, 0, 0, 0]), Buffer.from('INFOx'), Buffer.from([0])]); // odd size + pad
    const dataHdr = Buffer.concat([Buffer.from('data'), Buffer.alloc(4)]);
    dataHdr.writeUInt32LE(pcm.length, 4);
    const body = Buffer.concat([Buffer.from('WAVE'), fmt, list, dataHdr, pcm]);
    const riff = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), body]);
    riff.writeUInt32LE(body.length, 4);
    await writeFile(path, riff);

    const info = await readWavInfo(path);
    expect(info.dataOffset).toBe(12 + 24 + 14 + 8);
    expect(info.totalSamples).toBe(frames);
    const f = await readFrames(info, 500, 1);
    expect([f.readInt16LE(0), f.readInt16LE(2)]).toEqual([500, -500]);
  });

  it('leaves a marker in place when there is no zero crossing within the window', async () => {
    const path = join(tmp.dir, 'dc.wav');
    const pcm = Buffer.alloc(SR * 4, 0);
    for (let i = 0; i < SR * 2; i++) pcm.writeInt16LE(1000, i * 2); // constant DC offset
    const hdr = Buffer.alloc(44);
    hdr.write('RIFF', 0, 'ascii');
    hdr.writeUInt32LE(36 + pcm.length, 4);
    hdr.write('WAVEfmt ', 8, 'ascii');
    hdr.writeUInt32LE(16, 16);
    hdr.writeUInt16LE(1, 20);
    hdr.writeUInt16LE(2, 22);
    hdr.writeUInt32LE(SR, 24);
    hdr.writeUInt32LE(SR * 4, 28);
    hdr.writeUInt16LE(4, 32);
    hdr.writeUInt16LE(16, 34);
    hdr.write('data', 36, 'ascii');
    hdr.writeUInt32LE(pcm.length, 40);
    await writeFile(path, Buffer.concat([hdr, pcm]));
    const r = await snapToZeroCrossing(await readWavInfo(path), 24000);
    expect(r).toEqual({ sample: 24000, snapped: false });
  });

  it('keeps 24-bit sources 24-bit and sample-exact', async () => {
    const src = join(tmp.dir, 'sweep 24.wav');
    await makeSweep(src, { seconds: 12, codec: 'pcm_s24le' });
    const r = await splitSource({ source: src, outDir: join(tmp.dir, 'out24'), markers: [5] });
    expect(r.project.source.bitDepth).toBe(24);
    for (const f of r.export.files) expect((await probe(f)).bitDepth).toBe(24);
    expect(r.export.verification?.ok).toBe(true);
    expect(r.export.verification?.decodedTotal).toBe(12 * SR);
  });

  it('writes tags, cover art and pgap, and refuses to overwrite without asking', async () => {
    const src = join(tmp.dir, 'tagged.wav');
    const cover = join(tmp.dir, 'cover art.jpg');
    await makeSweep(src, { seconds: 8 });
    await makeCover(cover);
    const r = await splitSource({
      source: src,
      outDir: join(tmp.dir, 'tagged out'),
      markers: [3],
      titles: ['Intro', 'Café Song'],
      album: { title: 'Live at the Lantern Room', albumArtist: 'Some Band', year: 2026, genre: 'Rock', coverArt: cover },
    });
    expect(r.export.files.map((f) => f.split(/[\\/]/).pop())).toEqual(['01 Intro.m4a', '02 Café Song.m4a']);

    const tags = await readItunesTags(r.export.files[1]!);
    const text = (k: string) => tags.get(k)?.value.toString('utf8');
    expect(text('\u00a9nam')).toBe('Café Song');
    expect(text('\u00a9ART')).toBe('Some Band');
    expect(text('aART')).toBe('Some Band');
    expect(text('\u00a9alb')).toBe('Live at the Lantern Room');
    expect(text('\u00a9day')).toBe('2026');
    expect(text('\u00a9gen')).toBe('Rock');
    const trkn = tags.get('trkn')!.value;
    expect([trkn.readUInt16BE(2), trkn.readUInt16BE(4)]).toEqual([2, 2]);
    const disk = tags.get('disk')!.value;
    expect([disk.readUInt16BE(2), disk.readUInt16BE(4)]).toEqual([1, 1]);
    expect(tags.get('pgap')?.value.at(-1)).toBe(1);
    expect(tags.get('covr')?.value.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8])); // JPEG

    await expect(exportAlbum(r.project, join(tmp.dir, 'tagged out'))).rejects.toThrow(ExportError);
    await expect(exportAlbum(r.project, join(tmp.dir, 'tagged out'), { overwrite: true })).resolves.toBeTruthy();
  });
});

describe('one-file export with chapters (FR-14)', () => {
  it('writes one verified ALAC file with a chapter per track and a matching CUE sheet', async () => {
    const { exportChapterFile, readChapters } = await import('../src/core/chapters.js');
    const { parseCue } = await import('../src/core/markersIO.js');
    const { readFile } = await import('node:fs/promises');
    const tmp = await makeTempDir();
    try {
      const src = join(tmp.dir, 'show.wav');
      await makeSweep(src, { seconds: 40 });
      const s = await openAlbum(src, join(tmp.dir, 'p'));
      s.album.update({ title: 'Live – Été', albumArtist: 'Band' });
      await s.markers.add(10 * 48000, 'user', 'Two');
      await s.markers.add(20 * 48000, 'user', 'Skipped');
      await s.markers.add(25 * 48000, 'user', 'Three; = #x');
      s.markers.update(s.project.markers[0]!.id, { title: 'One' });
      s.markers.update(s.project.markers[2]!.id, { excluded: true });
      const r = await exportChapterFile(s.project, join(tmp.dir, 'out'));
      const m = s.project.markers.map((x) => x.sample);
      const lengths = [m[1]! - m[0]!, m[2]! - m[1]!, 40 * 48000 - m[3]!];
      expect(r.samples).toBe(lengths[0]! + lengths[1]! + lengths[2]!);
      expect(r.plan.dir).toBe(join(tmp.dir, 'out', 'Band', 'Live – Été (one file)'));
      const ch = await readChapters(r.plan.audioPath);
      expect(ch.map((c) => c.title)).toEqual(['One', 'Two', 'Three; = #x']);
      expect(ch[2]!.start).toBeCloseTo((lengths[0]! + lengths[1]!) / 48000, 3);
      const cue = parseCue(await readFile(r.plan.cuePath, 'utf8'));
      expect(cue.markers.map((x) => x.title)).toEqual(['One', 'Two', 'Three; = #x']);
      expect(cue.markers[1]!.seconds).toBeCloseTo(lengths[0]! / 48000, 1);

      // .m4b: the same file marked as an audiobook (iTunes stik = 2).
      const b = await exportChapterFile(s.project, join(tmp.dir, 'out'), { format: 'm4b' });
      expect(b.plan.audioPath.endsWith('Live – Été.m4b')).toBe(true);
      expect(b.sha256).toBe(r.sha256);
      expect((await readChapters(b.plan.audioPath)).map((c) => c.title)).toEqual(['One', 'Two', 'Three; = #x']);
      const bytes = await readFile(b.plan.audioPath);
      const stik = bytes.indexOf('stik');
      expect(stik).toBeGreaterThan(0);
      expect(bytes[stik + 20]).toBe(2); // 'stik', then the data atom: size, 'data', type, locale, value
      await s.close();
    } finally {
      await tmp.cleanup();
    }
  });
});
