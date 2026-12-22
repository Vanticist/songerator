/**
 * LV-Chordia's input features: librosa's hybrid constant-Q transform (288 bins, 36 per octave
 * from F#0, hop 512 at 22050 Hz), computed from precomputed sparse kernels ("DSP plans", one
 * per tuning bin). Ported from LV-Chordia's JavaScript entry (MIT); the kernels are generated
 * by librosa (ISC). The float32 rounding mirrors scipy so features match the reference.
 */
import { fft, hannWindow } from '../fft.js';

const f32 = Math.fround;

interface BranchMeta {
  stage: number;
  n_fft: number;
  hop: number;
  rows: number;
  startBin: number;
  window: string | null;
  phase: boolean;
  indices: TypedRef;
  indptr: TypedRef;
  real: TypedRef;
  imag: TypedRef;
  denominator: TypedRef;
}
interface TypedRef {
  dtype: '<u2' | '<u4' | '<f4' | '<f8';
  offset: number;
  length: number;
}
type Num = Uint16Array | Uint32Array | Float32Array | Float64Array;
interface Branch extends Omit<BranchMeta, 'indices' | 'indptr' | 'real' | 'imag' | 'denominator'> {
  indices: Num;
  indptr: Num;
  real: Num;
  imag: Num;
  denominator: Num;
}
export interface PlanMeta {
  binIndex: number;
  tuning: number;
  sampleRate: number;
  hop: number;
  bins: number;
  dataFile: string;
  dataBytes: number;
  dataSha256: string;
  branches: BranchMeta[];
}
export interface Plan {
  sampleRate: number;
  hop: number;
  bins: number;
  branches: Branch[];
}

const TYPES = { '<u2': Uint16Array, '<u4': Uint32Array, '<f4': Float32Array, '<f8': Float64Array } as const;

/** Turn a plan's metadata and its binary kernels into typed arrays. */
export function hydratePlan(meta: PlanMeta, bytes: ArrayBuffer): Plan {
  const view = (v: TypedRef): Num => new TYPES[v.dtype](bytes, v.offset, v.length);
  return {
    sampleRate: meta.sampleRate,
    hop: meta.hop,
    bins: meta.bins,
    branches: meta.branches.map((b) => ({
      ...b,
      indices: view(b.indices),
      indptr: view(b.indptr),
      real: view(b.real),
      imag: view(b.imag),
      denominator: view(b.denominator),
    })),
  };
}

function branchTransform(pcm: Float32Array, branch: Branch): { data: Float32Array; frames: number; rows: number } {
  const { n_fft: size, hop, rows } = branch;
  const frames = 1 + Math.floor(pcm.length / hop);
  const result = new Float32Array(frames * rows);
  const input = new Float64Array(size);
  const window = branch.window === 'hann' ? hannWindow(size) : null;
  const magnitudes = new Float32Array(size / 2 + 1);
  for (let t = 0; t < frames; t++) {
    const start = t * hop - size / 2;
    for (let j = 0; j < size; j++) input[j] = (start + j >= 0 && start + j < pcm.length ? pcm[start + j]! : 0) * (window ? window[j]! : 1);
    const s = fft(input);
    if (!branch.phase) for (let k = 0; k < magnitudes.length; k++) magnitudes[k] = Math.hypot(s.real[k]!, s.imag[k]!);
    for (let row = 0; row < rows; row++) {
      let re = 0;
      let im = 0;
      for (let n = branch.indptr[row]!; n < branch.indptr[row + 1]!; n++) {
        const k = branch.indices[n]!;
        const a = branch.real[n]!;
        const b = branch.imag[n]!;
        const c = branch.phase ? s.real[k]! : magnitudes[k]!;
        const d = branch.phase ? s.imag[k]! : 0;
        // scipy complex64 CSR accumulates complex64 products in row order.
        re = f32(re + f32(f32(a * c) - f32(b * d)));
        im = f32(im + f32(f32(a * d) + f32(b * c)));
      }
      re = f32(re / branch.denominator[row]!);
      im = f32(im / branch.denominator[row]!);
      result[t * rows + row] = Math.hypot(re, im);
    }
  }
  return { data: result, frames, rows };
}

/** Frame-major features [frames, 288]. `halve` is the Soxr 2:1 resampler. */
export function hybridCqt(pcm: Float32Array, plan: Plan, halve: (x: Float32Array) => Float32Array): { data: Float32Array; frames: number } {
  if (plan.sampleRate !== 22050 || plan.hop !== 512 || plan.bins !== 288) throw new Error('Unsupported chord DSP plan');
  const signals = [pcm];
  const lastStage = Math.max(...plan.branches.map((b) => b.stage));
  for (let i = 1; i <= lastStage; i++) signals.push(halve(signals[i - 1]!));
  const transformed = plan.branches.map((b) => branchTransform(signals[b.stage]!, b));
  const frames = Math.min(...transformed.map((x) => x.frames));
  const data = new Float32Array(frames * 288);
  transformed.forEach((value, i) => {
    const branch = plan.branches[i]!;
    for (let t = 0; t < frames; t++) data.set(value.data.subarray(t * value.rows, (t + 1) * value.rows), t * 288 + branch.startBin);
  });
  return { data, frames };
}
