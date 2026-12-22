/**
 * LV-Chordia's automatic tuning estimate (how far the band is from A = 440 Hz, in fractions
 * of a 36-per-octave bin), ported from LV-Chordia's JavaScript entry (MIT), itself a port of
 * librosa 0.11.0 (ISC). It picks which of the 100 precomputed CQT tables to use.
 */
import { fft, hannWindow } from '../fft.js';

const F = Math.fround;
const FFT_SIZE = 2048;
const HOP = 512;
const HANN = hannWindow(FFT_SIZE);
const EDGES = Float64Array.from({ length: 101 }, (_, i) => -0.5 + i * 0.01);

export interface Tuning {
  /** Offset in bins of 1/36 octave, −0.5 … 0.49. */
  tuning: number;
  /** Which DSP table (0–99) matches it. */
  binIndex: number;
}

export function estimateTuning(pcm: Float32Array, sr = 22050): Tuning {
  const peaks: [number, number][] = [];
  const frame = new Float64Array(FFT_SIZE);
  const magnitude = new Float32Array(FFT_SIZE / 2 + 1);
  const frames = 1 + Math.floor(pcm.length / HOP);
  for (let t = 0; t < frames; t++) {
    const begin = t * HOP - FFT_SIZE / 2;
    for (let i = 0; i < FFT_SIZE; i++) {
      const index = begin + i;
      frame[i] = (index < 0 || index >= pcm.length ? 0 : pcm[index]!) * HANN[i]!;
    }
    const { real, imag } = fft(frame);
    let maximum = 0;
    for (let i = 0; i < magnitude.length; i++) {
      magnitude[i] = Math.hypot(real[i]!, imag[i]!);
      maximum = Math.max(maximum, magnitude[i]!);
    }
    collectFramePeaks(magnitude, sr, peaks, maximum);
  }
  return summarizePeaks(peaks);
}

function collectFramePeaks(magnitude: Float32Array, sr: number, peaks: [number, number][], maximum: number): void {
  const first = Math.ceil((150 * FFT_SIZE) / sr);
  const end = Math.min(magnitude.length - 1, Math.ceil((Math.min(4000, sr / 2) * FFT_SIZE) / sr));
  const threshold = F(0.1 * maximum);
  for (let k = first; k < end; k++) {
    const left = magnitude[k - 1]!;
    const mid = magnitude[k]!;
    const right = magnitude[k + 1]!;
    // librosa localmax: strict left, non-strict right, after thresholding.
    if (!(mid > threshold && mid > left && mid >= right)) continue;
    // Numba's float32 stencil: neighbour sum/difference in float32, then double, then cast.
    const a = F(right + left) - 2 * mid;
    const b = F(right - left) / 2;
    const shift = Math.abs(b) >= Math.abs(a) ? 0 : F(-b / a);
    const avg = F(F(right - left) / 2);
    const skew = F(F(0.5 * avg) * shift);
    const pitch = F(((k + shift) * sr) / FFT_SIZE);
    const mag = F(mid + skew);
    if (pitch > 0) peaks.push([pitch, mag]);
  }
}

function summarizePeaks(peaks: [number, number][]): Tuning {
  if (peaks.length === 0) return { tuning: 0, binIndex: 50 };
  const ordered = peaks.map((x) => x[1]).sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  const median = ordered.length % 2 ? ordered[middle]! : F(F(ordered[middle - 1]! + ordered[middle]!) / 2);
  const histogram = new Array<number>(100).fill(0);
  for (const [pitch, mag] of peaks) {
    if (mag < median) continue;
    const octave = F(Math.log2(F(pitch / 27.5)));
    const scaled = F(36 * octave);
    let residual = F(scaled % 1);
    if (residual >= 0.5) residual = F(residual - 1);
    let lo = 0;
    let hi = EDGES.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (residual < EDGES[m]!) hi = m;
      else lo = m + 1;
    }
    const index = residual === EDGES[100] ? 99 : lo - 1;
    if (index >= 0 && index < 100) histogram[index]!++;
  }
  let binIndex = 0;
  for (let i = 1; i < histogram.length; i++) if (histogram[i]! > histogram[binIndex]!) binIndex = i;
  return { tuning: EDGES[binIndex]!, binIndex };
}
