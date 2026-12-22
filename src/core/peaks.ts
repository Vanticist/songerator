/**
 * Waveform peaks (FR-01): min/max per 256 frames over all channels, as 16-bit values.
 * Coarser zoom levels are derived from these in the renderer.
 *
 * Stored as a small binary file rather than JSON: a 3-hour file has ~2 million blocks,
 * which as JSON would be ~30 MB and too slow to parse for the 2 s reopen target (NFR-06).
 *
 * File layout (little-endian):
 *   0  "CSPK"   magic
 *   4  u32      format version (1)
 *   8  u32      block size in frames (256)
 *  12  u32      sample rate
 *  16  f64      total frames
 *  24  f64      block count
 *  32  i16[]    min0, max0, min1, max1, …
 */
import { createHash, type Hash } from 'node:crypto';
import { open, readFile, writeFile, rename } from 'node:fs/promises';
import type { WavInfo } from './wav.js';

export const PEAK_BLOCK = 256;
const MAGIC = 'CSPK';
const HEADER = 32;

export interface Peaks {
  blockSize: number;
  sampleRate: number;
  totalSamples: number;
  /** Interleaved min/max per block, scaled to the 16-bit range. */
  data: Int16Array;
}

export interface ScanResult {
  peaks: Peaks;
  /** sha256 of the whole WAV file, when requested. */
  sha256: string | null;
}

/**
 * Read the WAV once, front to back: build peaks from the data chunk and, optionally,
 * hash the whole file in the same pass. Reads are async and chunked so the caller's
 * event loop stays responsive.
 */
export async function scanWav(wav: WavInfo, opts: { hash?: boolean; onProgress?: (fraction: number) => void; chunkBlocks?: number } = {}): Promise<ScanResult> {
  const blocks = Math.ceil(wav.totalSamples / PEAK_BLOCK);
  const data = new Int16Array(blocks * 2);
  const hash: Hash | null = opts.hash ? createHash('sha256') : null;
  const chunkBlocks = opts.chunkBlocks ?? 4096; // 1M frames ≈ 4 MB at 16-bit stereo
  const chunkBytes = chunkBlocks * PEAK_BLOCK * wav.blockAlign;
  const fh = await open(wav.path, 'r');
  try {
    const { size: fileSize } = await fh.stat();
    if (hash && wav.dataOffset > 0) {
      const head = Buffer.alloc(wav.dataOffset);
      await fh.read(head, 0, head.length, 0);
      hash.update(head);
    }
    const dataBytes = wav.totalSamples * wav.blockAlign;
    // Two buffers so the next read can run while the current chunk is processed.
    const bufs = [Buffer.alloc(chunkBytes), Buffer.alloc(chunkBytes)];
    let pos = 0;
    let block = 0;
    let which = 0;
    let pending = fh.read(bufs[0]!, 0, Math.min(chunkBytes, dataBytes), wav.dataOffset);
    let lastReport = 0;
    while (pos < dataBytes) {
      const { bytesRead } = await pending;
      if (bytesRead === 0) throw new Error(`${wav.path}: unexpected end of file`);
      const buf = bufs[which]!;
      const nextPos = pos + bytesRead;
      which ^= 1;
      if (nextPos < dataBytes) {
        pending = fh.read(bufs[which]!, 0, Math.min(chunkBytes, dataBytes - nextPos), wav.dataOffset + nextPos);
      }
      const chunk = buf.subarray(0, bytesRead);
      hash?.update(chunk);
      block = accumulate(chunk, wav, data, block);
      pos = nextPos;
      if (opts.onProgress && pos - lastReport > dataBytes / 100) {
        lastReport = pos;
        opts.onProgress(pos / dataBytes);
      }
    }
    if (hash) {
      // Anything after the data chunk (e.g. LIST metadata) is part of the file hash too.
      for (let p = wav.dataOffset + dataBytes; p < fileSize; p += chunkBytes) {
        const n = Math.min(chunkBytes, fileSize - p);
        const tail = Buffer.alloc(n);
        await fh.read(tail, 0, n, p);
        hash.update(tail);
      }
    }
    opts.onProgress?.(1);
    return {
      peaks: { blockSize: PEAK_BLOCK, sampleRate: wav.sampleRate, totalSamples: wav.totalSamples, data },
      sha256: hash ? hash.digest('hex') : null,
    };
  } finally {
    await fh.close();
  }
}

/**
 * Fold a chunk of whole frames into the peaks array, starting at `block`.
 * Chunks are always a multiple of PEAK_BLOCK frames except the last one.
 * Returns the next block index.
 */
function accumulate(chunk: Buffer, wav: WavInfo, out: Int16Array, block: number): number {
  const frames = chunk.length / wav.blockAlign;
  const ch = wav.channels;
  if (wav.bytesPerSample === 2) {
    const s = new Int16Array(chunk.buffer, chunk.byteOffset, frames * ch);
    for (let f = 0; f < frames; f += PEAK_BLOCK) {
      const end = Math.min(frames, f + PEAK_BLOCK) * ch;
      let min = 32767;
      let max = -32768;
      for (let i = f * ch; i < end; i++) {
        const v = s[i]!;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      out[block * 2] = min;
      out[block * 2 + 1] = max;
      block++;
    }
  } else {
    for (let f = 0; f < frames; f += PEAK_BLOCK) {
      const end = Math.min(frames, f + PEAK_BLOCK) * ch * 3;
      let min = 32767;
      let max = -32768;
      for (let o = f * ch * 3; o < end; o += 3) {
        const v = chunk.readIntLE(o, 3) >> 8; // 24-bit → 16-bit range for display
        if (v < min) min = v;
        if (v > max) max = v;
      }
      out[block * 2] = min;
      out[block * 2 + 1] = max;
      block++;
    }
  }
  return block;
}

export async function writePeaks(path: string, peaks: Peaks): Promise<void> {
  const header = Buffer.alloc(HEADER);
  header.write(MAGIC, 0, 'ascii');
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(peaks.blockSize, 8);
  header.writeUInt32LE(peaks.sampleRate, 12);
  header.writeDoubleLE(peaks.totalSamples, 16);
  header.writeDoubleLE(peaks.data.length / 2, 24);
  const body = Buffer.from(peaks.data.buffer, peaks.data.byteOffset, peaks.data.byteLength);
  const tmp = `${path}.tmp`;
  await writeFile(tmp, Buffer.concat([header, body]));
  await rename(tmp, path);
}

export async function readPeaks(path: string): Promise<Peaks> {
  const buf = await readFile(path);
  if (buf.length < HEADER || buf.toString('ascii', 0, 4) !== MAGIC || buf.readUInt32LE(4) !== 1) {
    throw new Error(`${path} is not a peaks file`);
  }
  const count = buf.readDoubleLE(24);
  if (buf.length !== HEADER + count * 4) throw new Error(`${path} is truncated`);
  // Copy into an aligned buffer (readFile's offset is not guaranteed to be even).
  const data = new Int16Array(count * 2);
  new Uint8Array(data.buffer).set(buf.subarray(HEADER));
  return {
    blockSize: buf.readUInt32LE(8),
    sampleRate: buf.readUInt32LE(12),
    totalSamples: buf.readDoubleLE(16),
    data,
  };
}
