/**
 * Separating one track into a stems file: read it at the model's rate, run the model over
 * overlapping pieces cross-faded together (linear fades that sum to 1), and stream the result
 * to a 12-channel 16-bit WAV (stems in STEMS order, each left/right). Memory stays at a few
 * pieces whatever the track's length. Written to a .part file and renamed when complete.
 */
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { once } from 'node:events';
import type { StemSeparator } from './separator.js';
import { STEMS, STEMS_CHANNELS } from './types.js';

export interface SeparateOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** A WAVE_FORMAT_EXTENSIBLE header for 16-bit PCM (needed above 2 channels). */
export function wavHeader(channels: number, sampleRate: number, frames: number): Buffer {
  const dataBytes = frames * channels * 2;
  const h = Buffer.alloc(68);
  h.write('RIFF', 0);
  h.writeUInt32LE(60 + dataBytes, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(40, 16);
  h.writeUInt16LE(0xfffe, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.writeUInt16LE(22, 36);
  h.writeUInt16LE(16, 38);
  h.writeUInt32LE(0, 40); // no speaker positions: these are stems, not surround
  Buffer.from('0100000000001000800000aa00389b71', 'hex').copy(h, 44); // KSDATAFORMAT_SUBTYPE_PCM
  h.write('data', 60);
  h.writeUInt32LE(dataBytes, 64);
  return h;
}

/**
 * Separate planar stereo `mix` (left then right, `frames` each, at the separator's rate) into
 * `outPath`. Like Demucs's own tool, the mix is scaled to unit variance first and back after.
 */
export async function separateTrack(mix: Float32Array, frames: number, sep: StemSeparator, outPath: string, opts: SeparateOptions = {}): Promise<void> {
  const L = mix.subarray(0, frames);
  const R = mix.subarray(frames, 2 * frames);
  let sum = 0;
  for (let i = 0; i < frames; i++) sum += (L[i]! + R[i]!) / 2;
  const mean = frames ? sum / frames : 0;
  let v = 0;
  for (let i = 0; i < frames; i++) v += ((L[i]! + R[i]!) / 2 - mean) ** 2;
  const std = Math.sqrt(v / Math.max(1, frames)) || 1;

  const N = sep.segment;
  const overlap = Math.floor(N / 4);
  const stride = N - overlap;
  const pieces = Math.max(1, Math.ceil(Math.max(0, frames - overlap) / stride));
  const order = STEMS.map((s) => sep.stems.indexOf(s));
  if (order.some((i) => i < 0)) throw new Error('The separator does not produce every stem');
  const S = sep.stems.length;

  // acc holds the output from `accStart` on: one piece's worth, planar [stem][channel][N].
  let acc = new Float32Array(S * 2 * N);
  let accStart = 0;
  const part = `${outPath}.part`;
  const out = createWriteStream(part);
  const write = async (b: Buffer) => {
    if (!out.write(b)) await once(out, 'drain');
  };
  const flush = async (count: number) => {
    const b = Buffer.alloc(count * STEMS_CHANNELS * 2);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < STEMS.length; k++) {
        for (let c = 0; c < 2; c++) {
          const x = acc[(order[k]! * 2 + c) * N + i]! * std + mean / S;
          b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x * 32767))), (i * STEMS_CHANNELS + k * 2 + c) * 2);
        }
      }
    }
    await write(b);
  };

  try {
    await write(wavHeader(STEMS_CHANNELS, sep.sampleRate, frames));
    const input = new Float32Array(2 * N);
    for (let p = 0; p < pieces; p++) {
      if (opts.signal?.aborted) throw new Error('Cancelled');
      const start = p * stride;
      const len = Math.min(N, frames - start);
      input.fill(0);
      for (let i = 0; i < len; i++) {
        input[i] = (L[start + i]! - mean) / std;
        input[N + i] = (R[start + i]! - mean) / std;
      }
      const y = await sep.separate(input);
      const first = p === 0;
      const last = p === pieces - 1;
      // Fade in over the overlap (not on the first piece), fade out (not on the last).
      for (let i = 0; i < len; i++) {
        let w = 1;
        if (!first && i < overlap) w = i / overlap;
        if (!last && i >= N - overlap) w = (N - i) / overlap;
        const at = start - accStart + i;
        for (let j = 0; j < S * 2; j++) acc[j * N + at] = acc[j * N + at]! + y[j * N + i]! * w;
      }
      if (last) {
        await flush(frames - accStart);
      } else {
        // Everything before the next piece's start is final.
        await flush(stride);
        const next = new Float32Array(S * 2 * N);
        for (let j = 0; j < S * 2; j++) next.set(acc.subarray(j * N + stride, j * N + N), j * N);
        acc = next;
        accStart += stride;
      }
      opts.onProgress?.((p + 1) / pieces);
    }
    out.end();
    await once(out, 'close');
    await rename(part, outPath);
  } catch (e) {
    out.destroy();
    await rm(part, { force: true });
    throw e;
  }
}
