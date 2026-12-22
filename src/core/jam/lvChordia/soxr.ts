/**
 * 2:1 downsampling with libsoxr (very high quality), as librosa's hybrid CQT does between
 * octaves. Uses the WebAssembly build in wasm-audio-resampler (wrapper MIT; libsoxr
 * LGPL-2.1-or-later). Port of LV-Chordia's soxr.js (MIT).
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

interface SoxrModule {
  HEAPF32: Float32Array;
  _malloc(n: number): number;
  _free(p: number): void;
  _sizeof_soxr_io_spec_t(): number;
  _sizeof_soxr_quality_spec_t(): number;
  _soxr_io_spec(p: number, i: number, o: number): void;
  _soxr_quality_spec(p: number, recipe: number, flags: number): void;
  _soxr_create(inRate: number, outRate: number, channels: number, err: number, io: number, q: number, rt: number): number;
  _soxr_process(s: number, inp: number, ilen: number, idone: number, out: number, olen: number, odone: number): number;
  _soxr_delete(s: number): void;
  getValue(p: number, type: 'i32'): number;
  AsciiToString(p: number): string;
}

/** The pinned WebAssembly binary (as verified by LV-Chordia). */
const SOXR_WASM_SHA256 = '8ba2dbc5fcb132feb603ef0393b9bee4dba8bf7d5ce45ed6da21ec119586b207';

export async function createHalver(): Promise<(input: Float32Array) => Float32Array> {
  const loader = nodeRequire.resolve('wasm-audio-resampler/app/soxr_wasm.js');
  const wasmBinary = await readFile(loader.replace(/\.js$/, '.wasm'));
  const { createHash } = await import('node:crypto');
  if (createHash('sha256').update(wasmBinary).digest('hex') !== SOXR_WASM_SHA256) throw new Error('Unexpected libsoxr build');
  const factory = (nodeRequire(loader) as { default: (o: object) => Promise<SoxrModule> }).default;
  const module = await factory({ wasmBinary: new Uint8Array(wasmBinary) });
  return (input) => halve(module, input);
}

function halve(m: SoxrModule, input: Float32Array): Float32Array {
  const io = m._malloc(m._sizeof_soxr_io_spec_t());
  const q = m._malloc(m._sizeof_soxr_quality_spec_t());
  const err = m._malloc(4);
  const id = m._malloc(4);
  const od = m._malloc(4);
  m._soxr_io_spec(io, 0, 0);
  m._soxr_quality_spec(q, 4, 0);
  const state = m._soxr_create(2, 1, 1, err, io, q, 0);
  const ep = m.getValue(err, 'i32');
  if (ep) throw new Error(m.AsciiToString(ep));
  const cap = Math.ceil(input.length / 2) + 8192;
  const ip = m._malloc(input.byteLength);
  const op = m._malloc(cap * 4);
  m.HEAPF32.set(input, ip / 4);
  const blocks: Float32Array[] = [];
  try {
    let error = m._soxr_process(state, ip, input.length, id, op, cap, od);
    if (error) throw new Error(m.AsciiToString(error));
    if (m.getValue(id, 'i32') !== input.length) throw new Error('Input was not fully consumed');
    blocks.push(m.HEAPF32.slice(op / 4, op / 4 + m.getValue(od, 'i32')));
    for (let n = 0; n < 4; n++) {
      error = m._soxr_process(state, 0, 0, id, op, cap, od);
      if (error) throw new Error(m.AsciiToString(error));
      const count = m.getValue(od, 'i32');
      blocks.push(m.HEAPF32.slice(op / 4, op / 4 + count));
      if (!count) break;
      if (n === 3) throw new Error('Flush failed to terminate');
    }
    const result = new Float32Array(Math.ceil(input.length / 2));
    let offset = 0;
    for (const b of blocks) {
      result.set(b.subarray(0, Math.max(0, result.length - offset)), offset);
      offset += b.length;
      if (offset >= result.length) break;
    }
    // librosa rescales by 1/sqrt(ratio) after each downsampling.
    for (let n = 0; n < result.length; n++) result[n] = result[n]! / Math.sqrt(0.5);
    return result;
  } finally {
    m._soxr_delete(state);
    for (const p of [io, q, err, id, od, ip, op]) m._free(p);
  }
}
