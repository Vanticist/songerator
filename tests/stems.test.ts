import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HtDemucs } from '../src/core/stems/htdemucs.js';
import { readStereo } from '../src/core/stems/pcm.js';
import { separateTrack } from '../src/core/stems/separate.js';
import type { StemSeparator } from '../src/core/stems/separator.js';
import { STEMS, defaultMixer, mixerIsNeutral, stemGains } from '../src/core/stems/types.js';
import { ToolStore } from '../src/core/tools.js';
import { readWavInfo } from '../src/core/wav.js';
import { makeBand, makeTempDir } from './fixtures.js';

/** Reads a 12-channel stems file back: [stem][channel] float arrays. */
async function readStems(path: string): Promise<{ channels: number; rate: number; data: Float32Array[][] }> {
  const b = await readFile(path);
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  expect(b.readUInt16LE(20)).toBe(0xfffe);
  const channels = b.readUInt16LE(22);
  const rate = b.readUInt32LE(24);
  const frames = b.readUInt32LE(64) / (channels * 2);
  const data = STEMS.map(() => [new Float32Array(frames), new Float32Array(frames)]);
  for (let i = 0; i < frames; i++)
    for (let k = 0; k < STEMS.length; k++) for (let c = 0; c < 2; c++) data[k]![c]![i] = b.readInt16LE(68 + (i * channels + k * 2 + c) * 2) / 32767;
  return { channels, rate, data };
}

/** A fake model: the mix comes out as "vocals" (left) and "drums" (right swapped in), the rest silent. */
class FakeSeparator implements StemSeparator {
  readonly sampleRate = 44100;
  readonly segment = 1000;
  readonly stems = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'] as const;
  calls = 0;
  separate(mix: Float32Array): Promise<Float32Array> {
    this.calls++;
    const N = this.segment;
    const y = new Float32Array(6 * 2 * N);
    y.set(mix.subarray(0, N), (3 * 2 + 0) * N); // vocals L = mix L
    y.set(mix.subarray(N), (3 * 2 + 1) * N); // vocals R = mix R
    y.set(mix.subarray(0, N), (0 * 2 + 1) * N); // drums R = mix L
    return Promise.resolve(y);
  }
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}

describe('stem separation', () => {
  it('cross-fades overlapping pieces seamlessly into a 12-channel file, stems in display order', async () => {
    const tmp = await makeTempDir();
    try {
      const frames = 3456; // 5 pieces of 1000 with 250 overlap, the last one short
      const mix = new Float32Array(2 * frames);
      for (let i = 0; i < frames; i++) {
        mix[i] = Math.sin(i * 0.031) * 0.5;
        mix[frames + i] = Math.cos(i * 0.017) * 0.4;
      }
      const sep = new FakeSeparator();
      let last = 0;
      const out = join(tmp.dir, 'stems.wav');
      await separateTrack(mix, frames, sep, out, { onProgress: (f) => (last = f) });
      expect(sep.calls).toBe(5);
      expect(last).toBe(1);
      const r = await readStems(out);
      expect([r.channels, r.rate, r.data[0]![0]!.length]).toEqual([12, 44100, frames]);
      const v = STEMS.indexOf('vocals');
      const d = STEMS.indexOf('drums');
      let worst = 0;
      for (let i = 0; i < frames; i++) {
        worst = Math.max(
          worst,
          Math.abs(r.data[v]![0]![i]! - mix[i]!),
          Math.abs(r.data[v]![1]![i]! - mix[frames + i]!),
          Math.abs(r.data[d]![1]![i]! - mix[i]!),
        );
        expect(r.data[STEMS.indexOf('bass')]![0]![i]).toBeCloseTo(0, 3);
      }
      expect(worst).toBeLessThan(3e-3); // 16-bit rounding and the mean the model gets back
    } finally {
      await tmp.cleanup();
    }
  });

  it('removes the partial file when cancelled', async () => {
    const tmp = await makeTempDir();
    try {
      const ac = new AbortController();
      ac.abort();
      const out = join(tmp.dir, 'stems.wav');
      await expect(separateTrack(new Float32Array(4000), 2000, new FakeSeparator(), out, { signal: ac.signal })).rejects.toThrow('Cancelled');
      await expect(readFile(`${out}.part`)).rejects.toThrow();
      await expect(readFile(out)).rejects.toThrow();
    } finally {
      await tmp.cleanup();
    }
  });

  it('mixes: solo wins over mute; a neutral mixer plays the original', () => {
    const m = defaultMixer();
    expect(mixerIsNeutral(m)).toBe(true);
    m.guitar.mute = true;
    expect(stemGains(m)).toEqual([1, 1, 1, 0, 1, 1]);
    m.bass.solo = true;
    m.bass.volume = 0.5;
    expect(stemGains(m)).toEqual([0, 0, 0.5, 0, 0, 0]);
    expect(mixerIsNeutral(m)).toBe(false);
  });
});

// Downloads the stems model (136 MB) once into %TEMP%; set SG_OFFLINE=1 to skip.
describe.skipIf(!!process.env.SG_OFFLINE)('stems model', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  let sep: HtDemucs;
  const store = new ToolStore(join(tmpdir(), 'songerator-test-tools'));

  beforeAll(async () => {
    tmp = await makeTempDir();
    if (!(await store.path('stem-model'))) await store.install('stem-model');
    sep = await HtDemucs.load(store.dir('stem-model'), 'cpu');
  }, 900_000);
  afterAll(async () => {
    await sep?.dispose();
    await tmp?.cleanup();
  });

  it('separates a band into drums and bass that add back up to the mix', async () => {
    const path = join(tmp.dir, 'band.wav');
    await makeBand(path, { bars: 6 });
    const wav = await readWavInfo(path);
    const { planar, frames } = await readStereo(wav, 0, wav.totalSamples / wav.sampleRate);
    const out = join(tmp.dir, 'stems.wav');
    const t0 = performance.now();
    await separateTrack(planar, frames, sep, out);
    console.log(`separated ${(frames / 44100).toFixed(1)} s in ${((performance.now() - t0) / 1000).toFixed(1)} s on the CPU`);
    const { data } = await readStems(out);
    const energy = (x: Float32Array) => x.reduce((s, v) => s + v * v, 0);
    const mixE = energy(planar.subarray(0, frames));
    const stemE = Object.fromEntries(STEMS.map((s, k) => [s, energy(data[k]![0]!) / mixE]));
    console.log('stem energy / mix energy', Object.fromEntries(Object.entries(stemE).map(([k, v]) => [k, v.toFixed(3)])));
    let residual = 0;
    for (let i = 0; i < frames; i++) {
      const sum = STEMS.reduce((s, _, k) => s + data[k]![0]![i]!, 0);
      residual += (sum - planar[i]!) ** 2;
    }
    expect(residual / mixE).toBeLessThan(0.1);
    expect(stemE.drums).toBeGreaterThan(0.05);
    expect(stemE.bass).toBeGreaterThan(0.05);
    expect(stemE.vocals).toBeLessThan(0.1); // there is no singing
  }, 300_000);
});
