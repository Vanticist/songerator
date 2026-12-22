/**
 * Milestone 1 acceptance tests (spec §12, AT-01 … AT-04).
 * The AT-03 comparison here is written independently of src/core/verify.ts on purpose.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { probe } from '../src/core/ffmpeg.js';
import { sha256File } from '../src/core/open.js';
import { splitSource, type SplitResult } from '../src/core/split.js';
import { decodeToPcm } from '../src/core/verify.js';
import { readWavInfo, type WavInfo } from '../src/core/wav.js';
import { makeMp3, makeSweep, makeTempDir } from './fixtures.js';

const SR = 48000;
const FADE = 480; // 10 ms at 48 kHz

async function decodeAll(paths: string[], bitDepth: 16 | 24): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for (const p of paths) {
    const chunks: Buffer[] = [];
    await decodeToPcm(p, bitDepth, (c) => void chunks.push(c));
    out.push(Buffer.concat(chunks));
  }
  return out;
}

async function cachePcm(wav: WavInfo): Promise<Buffer> {
  const file = await readFile(wav.path);
  return file.subarray(wav.dataOffset, wav.dataOffset + wav.totalSamples * wav.blockAlign);
}

/** AT-03: concatenated tracks equal the cache, except the first and last FADE frames. */
function expectIdenticalExceptEdgeFades(concat: Buffer, source: Buffer, blockAlign: number): void {
  expect(concat.length).toBe(source.length);
  const edge = FADE * blockAlign;
  const inner = (b: Buffer) => b.subarray(edge, b.length - edge);
  // Buffer.equals first (fast); on failure find the first differing frame for a readable message.
  if (!inner(concat).equals(inner(source))) {
    const a = inner(concat);
    const b = inner(source);
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    throw new Error(`Samples differ at frame ${FADE + Math.floor(i / blockAlign)}`);
  }
  // And the fades really are fades: the edges differ from the source and start/end at silence.
  expect(concat.subarray(0, edge).equals(source.subarray(0, edge))).toBe(false);
  expect(concat.readInt16LE(0)).toBe(0);
}

function isCrossing(pcm: Buffer, frame: number, channels: number): boolean {
  let dir: string | null = null;
  for (let ch = 0; ch < channels; ch++) {
    const a = pcm.readInt16LE(((frame - 1) * channels + ch) * 2);
    const b = pcm.readInt16LE((frame * channels + ch) * 2);
    const d = a < 0 && b >= 0 ? 'up' : a >= 0 && b < 0 ? 'down' : null;
    if (!d || (dir && d !== dir)) return false;
    dir = d;
  }
  return true;
}

let tmp: Awaited<ReturnType<typeof makeTempDir>>;
let sweepWav: string;
let sweepMp3: string;

beforeAll(async () => {
  tmp = await makeTempDir();
  sweepWav = join(tmp.dir, 'sine sweep 60s.wav');
  sweepMp3 = join(tmp.dir, 'sine sweep 60s.mp3');
  await makeSweep(sweepWav);
  await makeMp3(sweepWav, sweepMp3);
});

afterAll(async () => {
  await tmp?.cleanup();
});

describe('AT-01: sample counts', () => {
  let r: SplitResult;
  beforeAll(async () => {
    r = await splitSource({ source: sweepWav, outDir: join(tmp.dir, 'at01'), markers: [10.0, 33.3], snap: false });
  });

  it('writes 3 files whose sample counts sum to exactly 2,880,000', async () => {
    const files = r.export.files;
    expect(files).toHaveLength(3);
    expect((await readdir(r.export.plan.albumDir)).filter((f) => f.endsWith('.m4a'))).toHaveLength(3);
    const decoded = await decodeAll(files, 16);
    const counts = decoded.map((b) => b.length / 4);
    expect(counts).toEqual([480_000, 1_118_400, 1_281_600]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(2_880_000);
  });
});

describe('AT-02: zero-crossing snap', () => {
  let r: SplitResult;
  let pcm: Buffer;
  beforeAll(async () => {
    r = await splitSource({ source: sweepWav, outDir: join(tmp.dir, 'at02'), markers: [10.0, 33.3], snap: true });
    pcm = await cachePcm(await readWavInfo(r.project.cache.wav));
  });

  it('puts every marker on a sample where both channels change sign, within 5 ms', () => {
    expect(r.placed).toHaveLength(2);
    for (const p of r.placed) {
      expect(p.snapped).toBe(true);
      expect(Math.abs(p.sample - p.requested)).toBeLessThanOrEqual(0.005 * SR);
      expect(isCrossing(pcm, p.sample, 2)).toBe(true);
    }
    expect(r.project.markers.map((m) => m.sample)).toEqual([0, ...r.placed.map((p) => p.sample)]);
  });

  it('still sums to exactly 2,880,000 samples', () => {
    expect(r.export.verification?.decodedTotal).toBe(2_880_000);
  });
});

describe('AT-03: decoded tracks match the source', () => {
  it('concatenated tracks are identical to the cache apart from the album-start and album-end fades', async () => {
    const sourceHashBefore = await sha256File(sweepWav);
    const r = await splitSource({ source: sweepWav, outDir: join(tmp.dir, 'at03'), markers: [10.0, 33.3] });
    const wav = await readWavInfo(r.project.cache.wav);
    const concat = Buffer.concat(await decodeAll(r.export.files, 16));
    expectIdenticalExceptEdgeFades(concat, await cachePcm(wav), wav.blockAlign);
    expect(r.export.verification?.ok).toBe(true);
    // NFR-05: the source is untouched.
    expect(await sha256File(sweepWav)).toBe(sourceHashBefore);
    // The cache is the decoded source itself, sample for sample.
    expect(wav.totalSamples).toBe(2_880_000);
  });
});

describe('AT-04: MP3 source', () => {
  it('exports ALAC and AT-03 holds against the decoded cache', async () => {
    const r = await splitSource({ source: sweepMp3, outDir: join(tmp.dir, 'at04'), markers: [10.0, 33.3] });
    expect(r.export.files).toHaveLength(3);
    for (const f of r.export.files) {
      expect(f.endsWith('.m4a')).toBe(true);
      const info = await probe(f);
      expect(info.codec).toBe('alac');
      expect(info.sampleRate).toBe(SR);
      expect(info.bitDepth).toBe(16);
    }
    const wav = await readWavInfo(r.project.cache.wav);
    const concat = Buffer.concat(await decodeAll(r.export.files, 16));
    expectIdenticalExceptEdgeFades(concat, await cachePcm(wav), wav.blockAlign);
    expect(r.export.verification?.ok).toBe(true);
  });
});
