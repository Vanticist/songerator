/**
 * Beat and downbeat tracking with Beat This! (Foscarin, Schlüter, Widmer, ISMIR 2024; code and
 * weights MIT, JKU Linz), from the ONNX export of its final0 model. This file is the model's
 * front end and post-processing, ported from beat_this (preprocessing, inference and the
 * "minimal" postprocessor): log-mel spectrogram, 30 s windows, peak picking.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { InferenceSession } from 'onnxruntime-node';
import type { BeatResult, BeatTracker } from './engines.js';
import { fft, hannWindow } from './fft.js';
import { createSession, ort, type Device } from '../ml/onnx.js';

const N_FFT = 1024;
const HOP = 441;
const MELS = 128;
const FPS = 50;
const CHUNK = 1500;
const BORDER = 6;

/** log1p(1000 · mel(|STFT| / sqrt(n_fft))), frame-major [frames, 128]; frames = 1 + ⌊n/441⌋. */
export function logMel(pcm: Float32Array, filterbank: Float32Array): { data: Float32Array; frames: number } {
  const frames = 1 + Math.floor(pcm.length / HOP);
  const window = hannWindow(N_FFT);
  const frame = new Float64Array(N_FFT);
  const mag = new Float32Array(N_FFT / 2 + 1);
  const out = new Float32Array(frames * MELS);
  const n = pcm.length;
  // center=True with reflect padding, as torch.stft.
  const at = (i: number) => {
    if (n === 1) return pcm[0]!;
    const period = 2 * (n - 1);
    const j = ((i % period) + period) % period;
    return pcm[j < n ? j : period - j]!;
  };
  const scale = 1 / Math.sqrt(N_FFT);
  for (let t = 0; t < frames; t++) {
    const start = t * HOP - N_FFT / 2;
    for (let i = 0; i < N_FFT; i++) frame[i] = at(start + i) * window[i]!;
    const s = fft(frame);
    for (let k = 0; k < mag.length; k++) mag[k] = Math.hypot(s.real[k]!, s.imag[k]!) * scale;
    for (let m = 0; m < MELS; m++) {
      let sum = 0;
      for (let k = 0; k < mag.length; k++) sum += mag[k]! * filterbank[k * MELS + m]!;
      out[t * MELS + m] = Math.log1p(1000 * sum);
    }
  }
  return { data: out, frames };
}

/** Window start frames: overlapping by the border, the last one moved to end at the end (split_piece). */
export function chunkStarts(frames: number): number[] {
  const starts: number[] = [];
  for (let s = -BORDER; s < frames - BORDER; s += CHUNK - 2 * BORDER) starts.push(s);
  if (frames > CHUNK - 2 * BORDER) starts[starts.length - 1] = frames - (CHUNK - BORDER);
  return starts;
}

/** Frames that are a local maximum within ±3 frames (70 ms) and above probability 0.5. */
export function pickPeaks(logits: Float32Array): number[] {
  const peaks: number[] = [];
  for (let i = 0; i < logits.length; i++) {
    const v = logits[i]!;
    if (!(v > 0)) continue;
    let max = -Infinity;
    for (let j = Math.max(0, i - 3); j <= Math.min(logits.length - 1, i + 3); j++) max = Math.max(max, logits[j]!);
    if (v === max) peaks.push(i);
  }
  // Adjacent peaks (equal maxima side by side) become their average position.
  const out: number[] = [];
  let p = peaks[0];
  let c = 1;
  for (let i = 1; i < peaks.length; i++) {
    const p2 = peaks[i]!;
    if (p2 - p! <= 1) {
      c++;
      p = p! + (p2 - p!) / c;
    } else {
      out.push(p!);
      p = p2;
      c = 1;
    }
  }
  if (p !== undefined) out.push(p);
  return out;
}

/** Downbeats moved onto their nearest beat, without duplicates. */
export function snapDownbeats(beats: number[], downbeats: number[]): number[] {
  if (!beats.length) return downbeats;
  const snapped = downbeats.map((d) => beats.reduce((best, b) => (Math.abs(b - d) < Math.abs(best - d) ? b : best), beats[0]!));
  return [...new Set(snapped)].sort((a, b) => a - b);
}

export class BeatThis implements BeatTracker {
  readonly id = 'beat-this-final0';

  private constructor(
    private readonly session: InferenceSession,
    private readonly filterbank: Float32Array,
  ) {}

  static async load(dir: string, device: Device): Promise<BeatThis> {
    const fb = await readFile(join(dir, 'mel-filterbank.bin'));
    const filterbank = new Float32Array(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength));
    if (filterbank.length !== (N_FFT / 2 + 1) * MELS) throw new Error('Unexpected mel filterbank');
    return new BeatThis(await createSession(join(dir, 'beat_this.onnx'), device), filterbank);
  }

  /** A sample input for timing devices: one 30 s window. */
  static sampleFeeds() {
    return { spect: new (ort().Tensor)('float32', new Float32Array(CHUNK * MELS).fill(1), [1, CHUNK, MELS]) };
  }

  async track(pcm: Float32Array): Promise<BeatResult> {
    const { data, frames } = logMel(pcm, this.filterbank);
    const beat = new Float32Array(frames).fill(-1000);
    const down = new Float32Array(frames).fill(-1000);
    const starts = chunkStarts(frames);
    // keep_first: earlier windows win where they overlap, so fill from the last window back.
    for (const s of [...starts].reverse()) {
      const input = new Float32Array(CHUNK * MELS);
      const from = Math.max(s, 0);
      const to = Math.min(s + CHUNK, frames);
      input.set(data.subarray(from * MELS, to * MELS), (from - s) * MELS);
      const out = await this.session.run({ spect: new (ort().Tensor)('float32', input, [1, CHUNK, MELS]) });
      const b = out.beat!.data as Float32Array;
      const d = out.downbeat!.data as Float32Array;
      for (let j = BORDER; j < CHUNK - BORDER; j++) {
        const f = s + j;
        if (f < 0 || f >= frames) continue;
        beat[f] = b[j]!;
        down[f] = d[j]!;
      }
    }
    const beats = pickPeaks(beat).map((f) => f / FPS);
    return {
      beats,
      downbeats: snapDownbeats(
        beats,
        pickPeaks(down).map((f) => f / FPS),
      ),
    };
  }

  dispose(): Promise<void> {
    return this.session.release();
  }
}
