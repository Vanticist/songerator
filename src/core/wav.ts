/**
 * Reading the PCM WAV cache by sample index. The header is parsed for real
 * (chunks are walked until "data"), never assumed to be 44 bytes.
 */
import { open, type FileHandle } from 'node:fs/promises';

export interface WavInfo {
  path: string;
  channels: number;
  sampleRate: number;
  bitsPerSample: 16 | 24;
  /** Bytes per sample of one channel. */
  bytesPerSample: 2 | 3;
  /** Bytes per frame (one sample on every channel). */
  blockAlign: number;
  dataOffset: number;
  dataBytes: number;
  /** Number of frames (samples per channel). */
  totalSamples: number;
}

const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

async function readAt(fh: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done === length ? buf : buf.subarray(0, done);
}

export async function readWavInfo(path: string): Promise<WavInfo> {
  const fh = await open(path, 'r');
  try {
    const { size: fileSize } = await fh.stat();
    const riff = await readAt(fh, 0, 12);
    const tag = riff.toString('ascii', 0, 4);
    if ((tag !== 'RIFF' && tag !== 'RF64') || riff.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error(`${path} is not a WAV file`);
    }
    const isRf64 = tag === 'RF64';
    let rf64DataSize: number | null = null;
    let fmt: { format: number; channels: number; sampleRate: number; blockAlign: number; bits: number } | null = null;

    let pos = 12;
    while (pos + 8 <= fileSize) {
      const header = await readAt(fh, pos, 8);
      const id = header.toString('ascii', 0, 4);
      let size = header.readUInt32LE(4);
      const body = pos + 8;

      if (id === 'ds64') {
        const ds = await readAt(fh, body, 16);
        rf64DataSize = Number(ds.readBigUInt64LE(8));
      } else if (id === 'fmt ') {
        const f = await readAt(fh, body, Math.min(size, 40));
        let format = f.readUInt16LE(0);
        if (format === WAVE_FORMAT_EXTENSIBLE && f.length >= 26) format = f.readUInt16LE(24); // SubFormat GUID's first 2 bytes
        fmt = {
          format,
          channels: f.readUInt16LE(2),
          sampleRate: f.readUInt32LE(4),
          blockAlign: f.readUInt16LE(12),
          bits: f.readUInt16LE(14),
        };
      } else if (id === 'data') {
        if (!fmt) throw new Error(`${path}: data chunk before fmt chunk`);
        if (fmt.format !== WAVE_FORMAT_PCM) throw new Error(`${path}: not integer PCM (format ${fmt.format})`);
        if (fmt.bits !== 16 && fmt.bits !== 24) throw new Error(`${path}: unsupported bit depth ${fmt.bits}`);
        if (isRf64 && size === 0xffffffff) {
          if (rf64DataSize === null) throw new Error(`${path}: RF64 without ds64 chunk`);
          size = rf64DataSize;
        }
        // A writer that could not seek back may leave the size unset: clamp to the file.
        const dataBytes = Math.min(size, fileSize - body);
        const bytesPerSample = (fmt.bits / 8) as 2 | 3;
        const blockAlign = fmt.channels * bytesPerSample;
        if (fmt.blockAlign !== blockAlign) throw new Error(`${path}: unexpected block align ${fmt.blockAlign}`);
        return {
          path,
          channels: fmt.channels,
          sampleRate: fmt.sampleRate,
          bitsPerSample: fmt.bits,
          bytesPerSample,
          blockAlign,
          dataOffset: body,
          dataBytes,
          totalSamples: Math.floor(dataBytes / blockAlign),
        };
      }
      pos = body + size + (size & 1); // chunks are padded to an even size
    }
    throw new Error(`${path}: no data chunk`);
  } finally {
    await fh.close();
  }
}

/** Byte offset of a frame in the WAV file. */
export function frameOffset(info: WavInfo, sample: number): number {
  return info.dataOffset + sample * info.blockAlign;
}

/** Read frames [start, start + count) as raw interleaved PCM bytes. */
export async function readFrames(info: WavInfo, start: number, count: number): Promise<Buffer> {
  if (start < 0 || count < 0 || start + count > info.totalSamples) {
    throw new RangeError(`Frames ${start}..${start + count} outside 0..${info.totalSamples}`);
  }
  const fh = await open(info.path, 'r');
  try {
    return await readAt(fh, frameOffset(info, start), count * info.blockAlign);
  } finally {
    await fh.close();
  }
}

/** Stream frames [start, end) in chunks of at most chunkFrames frames. */
export async function* streamFrames(info: WavInfo, start: number, end: number, chunkFrames = 65536): AsyncGenerator<{ firstFrame: number; data: Buffer }> {
  if (start < 0 || end < start || end > info.totalSamples) {
    throw new RangeError(`Frames ${start}..${end} outside 0..${info.totalSamples}`);
  }
  const fh = await open(info.path, 'r');
  try {
    for (let f = start; f < end; f += chunkFrames) {
      const n = Math.min(chunkFrames, end - f);
      const data = await readAt(fh, frameOffset(info, f), n * info.blockAlign);
      if (data.length !== n * info.blockAlign) throw new Error(`${info.path}: short read at frame ${f}`);
      yield { firstFrame: f, data };
    }
  } finally {
    await fh.close();
  }
}

/** Read one sample value (signed integer) from an interleaved PCM buffer. */
export function getSample(buf: Buffer, frame: number, channel: number, channels: number, bytesPerSample: 2 | 3): number {
  const off = (frame * channels + channel) * bytesPerSample;
  return bytesPerSample === 2 ? buf.readInt16LE(off) : buf.readIntLE(off, 3);
}

export function setSample(buf: Buffer, frame: number, channel: number, channels: number, bytesPerSample: 2 | 3, value: number): void {
  const off = (frame * channels + channel) * bytesPerSample;
  if (bytesPerSample === 2) buf.writeInt16LE(value, off);
  else buf.writeIntLE(value, off, 3);
}
