/**
 * Recording analysis for split suggestions (FR-09) and, later, the MCP server (spec §9).
 *
 * One pass over the WAV cache builds an RMS envelope: one loudness value (dBFS) per 50 ms.
 * Silences are then found from the envelope for any threshold instantly, instead of running
 * ffmpeg's silencedetect again for every setting; at 50 ms resolution the result is the same.
 * The envelope is cached in analysis.json, keyed by the source's sha256.
 */
import { open, readFile, rename, writeFile } from 'node:fs/promises';
import { readFrames, type WavInfo } from './wav.js';

export const ENVELOPE_MS = 50;
const FLOOR_DB = -120;

export interface Analysis {
  version: 2;
  sha256: string;
  sampleRate: number;
  totalSamples: number;
  /** Frames per envelope value. */
  windowSamples: number;
  /** RMS level per window in dBFS, rounded to 0.1 dB. */
  rmsDb: number[];
  /**
   * Spectral flatness per window (0 = pure tone, ~0.56 = white noise), from a 512-point
   * spectrum at the window's centre, rounded to 0.01. Applause and crowd noise score high.
   */
  flatness: number[];
}

const FFT_N = 512;

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

const HANN = Float64Array.from({ length: FFT_N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_N - 1)));

/** Geometric over arithmetic mean of the power spectrum (bins 1..N/2), of a mono frame. */
function spectralFlatness(frame: Float64Array, re: Float64Array, im: Float64Array): number {
  for (let i = 0; i < FFT_N; i++) {
    re[i] = frame[i]! * HANN[i]!;
    im[i] = 0;
  }
  fft(re, im);
  let logSum = 0;
  let sum = 0;
  const bins = FFT_N / 2;
  for (let k = 1; k <= bins; k++) {
    const p = re[k]! * re[k]! + im[k]! * im[k]! + 1e-12;
    logSum += Math.log(p);
    sum += p;
  }
  return Math.exp(logSum / bins) / (sum / bins);
}

export interface Silence {
  /** First sample of the silence. */
  start: number;
  /** End sample (exclusive). */
  end: number;
  /** Quietest window's level, dBFS. */
  minDb: number;
  /** Centre sample of the quietest window inside the silence. */
  quietest: number;
}

export interface SuggestOptions {
  /** Windows quieter than this count as silence (dBFS). Spec default −40 dB. */
  thresholdDb: number;
  /** Minimum silence length in seconds. Spec default 1.0 s. */
  minSilenceSec: number;
}

export const DEFAULT_SUGGEST: SuggestOptions = { thresholdDb: -40, minSilenceSec: 1.0 };

/** Read the WAV once and compute the RMS envelope over all channels. */
export async function computeEnvelope(wav: WavInfo, sha256: string, onProgress?: (fraction: number) => void): Promise<Analysis> {
  const windowSamples = Math.max(1, Math.round((ENVELOPE_MS / 1000) * wav.sampleRate));
  const windows = Math.ceil(wav.totalSamples / windowSamples);
  const rmsDb = new Array<number>(windows);
  const flatness = new Array<number>(windows);
  const frame = new Float64Array(FFT_N);
  const re = new Float64Array(FFT_N);
  const im = new Float64Array(FFT_N);
  const ch = wav.channels;
  const fullScale = wav.bytesPerSample === 2 ? 32768 : 8388608;
  const chunkWindows = 400; // 20 s per read
  const chunkFrames = chunkWindows * windowSamples;
  const buf = Buffer.alloc(chunkFrames * wav.blockAlign);
  const fh = await open(wav.path, 'r');
  try {
    let w = 0;
    for (let f = 0; f < wav.totalSamples; f += chunkFrames) {
      const frames = Math.min(chunkFrames, wav.totalSamples - f);
      const bytes = frames * wav.blockAlign;
      const { bytesRead } = await fh.read(buf, 0, bytes, wav.dataOffset + f * wav.blockAlign);
      if (bytesRead !== bytes) throw new Error(`${wav.path}: short read`);
      const view = wav.bytesPerSample === 2 ? new Int16Array(buf.buffer, buf.byteOffset, frames * ch) : null;
      for (let wf = 0; wf < frames; wf += windowSamples) {
        const end = Math.min(frames, wf + windowSamples);
        let sum = 0;
        if (view) {
          for (let i = wf * ch; i < end * ch; i++) {
            const v = view[i]!;
            sum += v * v;
          }
        } else {
          for (let o = wf * ch * 3; o < end * ch * 3; o += 3) {
            const v = buf.readIntLE(o, 3);
            sum += v * v;
          }
        }
        const rms = Math.sqrt(sum / ((end - wf) * ch)) / fullScale;
        const db = rms > 0 ? 20 * Math.log10(rms) : FLOOR_DB;
        // Flatness of a mono mix at the centre of the window (0 when too short or silent).
        let flat = 0;
        const f0 = Math.floor((wf + end) / 2) - FFT_N / 2;
        if (db > -70 && f0 >= wf - windowSamples && f0 >= 0 && f0 + FFT_N <= frames) {
          for (let i = 0; i < FFT_N; i++) {
            let v = 0;
            for (let c = 0; c < ch; c++) {
              const idx = (f0 + i) * ch + c;
              v += view ? view[idx]! : buf.readIntLE(idx * 3, 3);
            }
            frame[i] = v / ch;
          }
          flat = spectralFlatness(frame, re, im);
        }
        flatness[w] = Math.round(flat * 100) / 100;
        rmsDb[w++] = Math.round(Math.max(FLOOR_DB, db) * 10) / 10;
      }
      onProgress?.((f + frames) / wav.totalSamples);
    }
  } finally {
    await fh.close();
  }
  return { version: 2, sha256, sampleRate: wav.sampleRate, totalSamples: wav.totalSamples, windowSamples, rmsDb, flatness };
}

export async function writeAnalysis(path: string, a: Analysis): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(a), 'utf8');
  await rename(`${path}.tmp`, path);
}

/** Read a cached analysis if it belongs to this source. */
export async function readAnalysis(path: string, sha256: string): Promise<Analysis | null> {
  try {
    const a = JSON.parse(await readFile(path, 'utf8')) as Analysis;
    return a.version === 2 && a.sha256 === sha256 ? a : null;
  } catch {
    return null;
  }
}

/** Silences: runs of windows below the threshold lasting at least minSilenceSec. */
export function findSilences(a: Analysis, opts: SuggestOptions): Silence[] {
  const minWindows = Math.max(1, Math.round((opts.minSilenceSec * 1000) / ENVELOPE_MS));
  const out: Silence[] = [];
  const n = a.rmsDb.length;
  let i = 0;
  while (i < n) {
    if (a.rmsDb[i]! >= opts.thresholdDb) {
      i++;
      continue;
    }
    let j = i;
    let minDb = Infinity;
    let minAt = i;
    while (j < n && a.rmsDb[j]! < opts.thresholdDb) {
      if (a.rmsDb[j]! < minDb) {
        minDb = a.rmsDb[j]!;
        minAt = j;
      }
      j++;
    }
    if (j - i >= minWindows) {
      // The middle of the longest stretch within 3 dB of the minimum: for digital silence
      // that is the middle of the gap, not its first window.
      let best = { from: minAt, len: 1 };
      for (let k = i; k < j;) {
        if (a.rmsDb[k]! > minDb + 3) {
          k++;
          continue;
        }
        let e = k;
        while (e < j && a.rmsDb[e]! <= minDb + 3) e++;
        if (e - k > best.len) best = { from: k, len: e - k };
        k = e;
      }
      out.push({
        start: i * a.windowSamples,
        end: Math.min(a.totalSamples, j * a.windowSamples),
        minDb,
        quietest: Math.min(a.totalSamples - 1, Math.round((best.from + best.len / 2) * a.windowSamples)),
      });
    }
    i = j;
  }
  return out;
}

export interface SplitSuggestion {
  sample: number;
  reason: string;
  confidence: number;
}

/**
 * Suggested split points: one per silence, at its quietest moment. Silences touching the
 * start or end of the recording are lead-in/lead-out, not gaps between songs.
 * Points within 1 s of `existing` markers are left out.
 */
export function suggestSplits(a: Analysis, opts: SuggestOptions, existing: number[] = []): SplitSuggestion[] {
  const sr = a.sampleRate;
  const out: SplitSuggestion[] = [];
  for (const s of findSilences(a, opts)) {
    if (s.start <= 0 || s.end >= a.totalSamples) continue;
    const sample = s.quietest;
    if (sample < sr || a.totalSamples - sample < sr) continue;
    if (existing.some((m) => Math.abs(m - sample) < sr)) continue;
    if (out.length && sample - out[out.length - 1]!.sample < sr) continue;
    const seconds = (s.end - s.start) / sr;
    // Longer and deeper silences are more likely real gaps between songs.
    const depth = Math.min(1, Math.max(0, (opts.thresholdDb - s.minDb) / 30));
    const confidence = Math.round(Math.min(0.99, 0.35 + Math.min(seconds, 5) / 10 + depth * 0.15) * 100) / 100;
    out.push({ sample, reason: `silence ${seconds.toFixed(1)}s`, confidence });
  }
  return out;
}

export interface Range {
  start: number;
  end: number;
}

/**
 * Applause-like ranges (spec §9): loud, noisy (high spectral flatness) and without a clear
 * pitch, for at least `minSec`. Flatness is averaged over 1 s first, so a cymbal crash or a
 * drum fill does not count. A heuristic: good enough to point an AI at the ends of songs.
 */
export function findApplause(a: Analysis, opts: { minFlatness?: number; minDb?: number; minSec?: number } = {}): Range[] {
  const minFlat = opts.minFlatness ?? 0.3;
  const minDb = opts.minDb ?? -45;
  const minWindows = Math.round(((opts.minSec ?? 2) * 1000) / ENVELOPE_MS);
  const half = Math.round(500 / ENVELOPE_MS);
  const n = a.flatness.length;
  // Prefix sums for a centred 1 s moving average.
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i]! + a.flatness[i]!;
  const out: Range[] = [];
  let runStart = -1;
  for (let i = 0; i <= n; i++) {
    let hit = false;
    if (i < n) {
      const lo = Math.max(0, i - half);
      const hi = Math.min(n, i + half + 1);
      hit = (pre[hi]! - pre[lo]!) / (hi - lo) >= minFlat && a.rmsDb[i]! >= minDb;
    }
    if (hit && runStart < 0) runStart = i;
    if (!hit && runStart >= 0) {
      if (i - runStart >= minWindows) out.push({ start: runStart * a.windowSamples, end: Math.min(a.totalSamples, i * a.windowSamples) });
      runStart = -1;
    }
  }
  return out;
}

/** The envelope averaged (in power) to one value per `seconds`, in whole dB, over [start, end) samples. */
export function downsampleEnvelope(a: Analysis, seconds: number, start = 0, end = a.totalSamples): number[] {
  const per = Math.max(1, Math.round((seconds * 1000) / ENVELOPE_MS));
  const w0 = Math.floor(start / a.windowSamples);
  const w1 = Math.min(a.rmsDb.length, Math.ceil(end / a.windowSamples));
  const out: number[] = [];
  for (let w = w0; w < w1; w += per) {
    let p = 0;
    const hi = Math.min(w1, w + per);
    for (let i = w; i < hi; i++) p += 10 ** (a.rmsDb[i]! / 10);
    out.push(Math.round(Math.max(FLOOR_DB, 10 * Math.log10(p / (hi - w)))));
  }
  return out;
}

/** RMS level in dBFS (−120 floor) per `bin` frames over [s0, s1), read straight from the WAV. */
export async function loudnessWindow(wav: WavInfo, s0: number, s1: number, bin: number): Promise<number[]> {
  const buf = await readFrames(wav, s0, s1 - s0);
  const ch = wav.channels;
  const bps = wav.bytesPerSample;
  const full = bps === 2 ? 32768 : 8388608;
  const dbfs: number[] = [];
  for (let f = 0; f < s1 - s0; f += bin) {
    const e = Math.min(s1 - s0, f + bin);
    let sum = 0;
    for (let i = f * ch; i < e * ch; i++) {
      const v = bps === 2 ? buf.readInt16LE(i * 2) : buf.readIntLE(i * 3, 3);
      sum += v * v;
    }
    const rms = Math.sqrt(sum / ((e - f) * ch)) / full;
    dbfs.push(rms > 0 ? Math.round(Math.max(-120, 20 * Math.log10(rms)) * 10) / 10 : -120);
  }
  return dbfs;
}
