/**
 * Opening a source (spec §7 "On open"): probe it, get a PCM WAV for it, and build peaks.
 *
 * - A source that already is a 16/24-bit PCM WAV is used directly as the cache (read-only),
 *   which saves copying gigabytes. Anything else is decoded once with ffmpeg.
 * - The WAV is read once, front to back, to build peaks; for a WAV source the same pass
 *   also computes the source's sha256.
 * - A stamp file remembers the source's size and mtime, so reopening skips all of this.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { decodeToCache, probe, type BitDepth } from './ffmpeg.js';
import { readPeaks, scanWav, writePeaks, type Peaks } from './peaks.js';
import { createProject, type AlbumInfo, type Project } from './project.js';
import { readWavInfo, type WavInfo } from './wav.js';
import { samePath } from './paths.js';

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { highWaterMark: 4 << 20 })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

interface CacheStamp {
  version: 2;
  sourceSize: number;
  sourceMtimeMs: number;
  sha256: string;
  bitDepth: BitDepth;
  /** The source WAV itself is the cache. */
  direct: boolean;
  /** library.ts fingerprint: a copy of the source (other folder or modified time) reuses the cache. */
  fingerprint?: string;
}

export interface OpenProgress {
  phase: 'probe' | 'decode' | 'scan' | 'hash' | 'done';
  /** 0..1 when known. */
  fraction?: number;
}

export interface OpenedSource {
  project: Project;
  wav: WavInfo;
  peaks: Peaks;
  /** True when the cache was reused without reading the audio. */
  fromCache: boolean;
}

export function cachePaths(cacheDir: string): Project['cache'] {
  return {
    wav: resolve(join(cacheDir, 'source.wav')),
    peaks: resolve(join(cacheDir, 'peaks.bin')),
    analysis: resolve(join(cacheDir, 'analysis.json')),
  };
}

async function readStamp(path: string): Promise<CacheStamp | null> {
  try {
    const s = JSON.parse(await readFile(path, 'utf8')) as CacheStamp;
    return s.version === 2 ? s : null;
  } catch {
    return null;
  }
}

/** Whether the source can be used as its own cache: a plain 16/24-bit PCM WAV. */
async function directWav(source: string, bitDepth: BitDepth): Promise<WavInfo | null> {
  if (extname(source).toLowerCase() !== '.wav') return null;
  try {
    const info = await readWavInfo(source);
    return info.bitsPerSample === bitDepth ? info : null;
  } catch {
    return null;
  }
}

/**
 * Make sure the cache for `sourcePath` exists and is current. Returns the WAV to read,
 * the peaks and the source's sha256.
 */
export async function prepareCache(
  sourcePath: string,
  cacheDir: string,
  onProgress?: (p: OpenProgress) => void,
  fingerprint?: string,
): Promise<{ wav: WavInfo; peaks: Peaks; sha256: string; bitDepth: BitDepth; cache: Project['cache']; fromCache: boolean }> {
  const source = resolve(sourcePath);
  const paths = cachePaths(cacheDir);
  const stampPath = join(cacheDir, 'source.stamp.json');
  await mkdir(cacheDir, { recursive: true });
  const st = await stat(source);

  // Fast path: nothing changed since the last open.
  const stamp = await readStamp(stampPath);
  const sameFile = stamp && stamp.sourceSize === st.size && (stamp.sourceMtimeMs === st.mtimeMs || (!!fingerprint && stamp.fingerprint === fingerprint));
  if (stamp && sameFile) {
    try {
      const wavPath = stamp.direct ? source : paths.wav;
      const [wav, peaks] = await Promise.all([readWavInfo(wavPath), readPeaks(paths.peaks)]);
      if (peaks.totalSamples === wav.totalSamples) {
        onProgress?.({ phase: 'done', fraction: 1 });
        return { wav, peaks, sha256: stamp.sha256, bitDepth: stamp.bitDepth, cache: { ...paths, wav: wavPath }, fromCache: true };
      }
    } catch {
      /* fall through and rebuild */
    }
  }

  onProgress?.({ phase: 'probe' });
  const info = await probe(source);
  const direct = await directWav(source, info.bitDepth);
  let wav: WavInfo;
  let sha256: string;
  let peaks: Peaks;
  if (direct) {
    const scan = await scanWav(direct, { hash: true, onProgress: (fraction) => onProgress?.({ phase: 'scan', fraction }) });
    wav = direct;
    peaks = scan.peaks;
    sha256 = scan.sha256!;
  } else {
    if (samePath(source, paths.wav)) throw new Error('The cache must not overwrite the source file');
    onProgress?.({ phase: 'decode' });
    const hashing = sha256File(source);
    await decodeToCache(source, paths.wav, info.bitDepth);
    wav = await readWavInfo(paths.wav);
    if (wav.sampleRate !== info.sampleRate || wav.channels !== info.channels || wav.bitsPerSample !== info.bitDepth) {
      throw new Error(
        `Decoded cache (${wav.sampleRate} Hz, ${wav.channels} ch, ${wav.bitsPerSample}-bit) does not match the source ` +
          `(${info.sampleRate} Hz, ${info.channels} ch, ${info.bitDepth}-bit)`,
      );
    }
    peaks = (await scanWav(wav, { onProgress: (fraction) => onProgress?.({ phase: 'scan', fraction }) })).peaks;
    onProgress?.({ phase: 'hash' });
    sha256 = await hashing;
  }
  await writePeaks(paths.peaks, peaks);
  const newStamp: CacheStamp = {
    version: 2,
    sourceSize: st.size,
    sourceMtimeMs: st.mtimeMs,
    sha256,
    bitDepth: info.bitDepth,
    direct: !!direct,
    ...(fingerprint ? { fingerprint } : {}),
  };
  await writeFile(stampPath, JSON.stringify(newStamp), 'utf8');
  onProgress?.({ phase: 'done', fraction: 1 });
  return { wav, peaks, sha256, bitDepth: info.bitDepth, cache: { ...paths, wav: wav.path }, fromCache: false };
}

/** Open a source file as a new project. The source is only ever read. */
export async function openSource(
  sourcePath: string,
  cacheDir: string,
  album: Partial<AlbumInfo> = {},
  onProgress?: (p: OpenProgress) => void,
  fingerprint?: string,
): Promise<OpenedSource> {
  const source = resolve(sourcePath);
  const c = await prepareCache(source, cacheDir, onProgress, fingerprint);
  const project = createProject(
    {
      path: source,
      sha256: c.sha256,
      sampleRate: c.wav.sampleRate,
      channels: c.wav.channels,
      bitDepth: c.bitDepth,
      totalSamples: c.wav.totalSamples, // from the WAV header, not ffprobe's duration
    },
    c.cache,
    album,
  );
  return { project, wav: c.wav, peaks: c.peaks, fromCache: c.fromCache };
}
