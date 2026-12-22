/**
 * Radix-2 FFT and window functions, shared by the beat and chord front ends.
 * Adapted from audiorective (MIT) by way of LV-Chordia's JavaScript entry (MIT); the arithmetic
 * is unchanged so features match the reference implementation.
 */

/** Periodic window, as torch.hann_window and scipy's get_window use. */
export function hannWindow(length: number): Float64Array {
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) out[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length);
  return out;
}

interface Plan {
  size: number;
  reverse: Uint32Array;
  cos: Float64Array;
  sin: Float64Array;
}

const plans = new Map<number, Plan>();

function planFor(size: number): Plan {
  let plan = plans.get(size);
  if (plan) return plan;
  if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0) throw new RangeError(`FFT size must be a power of two, got ${size}`);
  const reverse = new Uint32Array(size);
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  const bits = Math.log2(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    reverse[i] = r;
  }
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = -Math.sin((2 * Math.PI * i) / size);
  }
  plan = { size, reverse, cos, sin };
  plans.set(size, plan);
  return plan;
}

function transform(plan: Plan, re: Float64Array, im: Float64Array): void {
  const n = plan.size;
  for (let i = 0; i < n; i++) {
    const j = plan.reverse[i]!;
    if (j > i) {
      let t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
      t = im[i]!;
      im[i] = im[j]!;
      im[j] = t;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const c = plan.cos[k * step]!;
        const d = plan.sin[k * step]!;
        const tr = re[b]! * c - im[b]! * d;
        const ti = re[b]! * d + im[b]! * c;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
      }
    }
  }
}

/** Spectrum of a real frame: the first size/2 + 1 bins, as float32 like the reference. */
export function fft(frame: Float64Array): { real: Float32Array; imag: Float32Array } {
  const size = frame.length;
  const plan = planFor(size);
  const re = Float64Array.from(frame);
  const im = new Float64Array(size);
  transform(plan, re, im);
  const bins = size / 2 + 1;
  const real = new Float32Array(bins);
  const imag = new Float32Array(bins);
  for (let k = 0; k < bins; k++) {
    real[k] = re[k]!;
    imag[k] = im[k]!;
  }
  return { real, imag };
}
