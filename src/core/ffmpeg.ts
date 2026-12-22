/**
 * Thin wrappers around the bundled ffmpeg / ffprobe binaries.
 * ffmpeg is the only thing in the app that reads or writes audio files.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const nodeRequire = createRequire(import.meta.url);

/** In a packaged Electron app the binaries live in app.asar.unpacked, not inside the asar archive. */
function unpacked(p: string): string {
  return p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

export const ffmpegPath: string = unpacked(nodeRequire('ffmpeg-static') as string);
export const ffprobePath: string = unpacked((nodeRequire('ffprobe-static') as { path: string }).path);

export class FfmpegError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
    readonly exitCode: number | null,
  ) {
    super(stderr.trim() ? `${message}\n${stderr.trim()}` : message);
    this.name = 'FfmpegError';
  }
}

/** Spawn a binary, wait for it to exit, and return stdout/stderr. Rejects on a non-zero exit code. */
export function run(bin: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new FfmpegError(`${bin} exited with code ${code}`, stderr, code));
    });
  });
}

/** Spawn ffmpeg with stdin/stdout pipes, for streaming PCM in or out. */
export function spawnFfmpeg(args: string[]): ChildProcessWithoutNullStreams {
  return spawn(ffmpegPath, ['-hide_banner', '-nostdin', ...args], { windowsHide: true });
}

/** Wait for a spawned process to exit; reject with its stderr if it fails. */
export function waitForExit(child: ChildProcessWithoutNullStreams, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new FfmpegError(`${what}: ffmpeg exited with code ${code}`, stderr, code));
    });
  });
}

export type BitDepth = 16 | 24;

export interface ProbeInfo {
  codec: string;
  sampleRate: number;
  channels: number;
  /** Bit depth the cache and the export use: 24 for 24-bit sources, 16 for everything else (NFR-04). */
  bitDepth: BitDepth;
  /** Duration as ffprobe reports it. Informational only: totalSamples comes from the decoded WAV header. */
  durationSec: number | null;
}

interface FfprobeStream {
  codec_name?: string;
  sample_rate?: string;
  channels?: number;
  bits_per_sample?: number;
  bits_per_raw_sample?: string;
  duration?: string;
}

/** Read the first audio stream's format with ffprobe. */
export async function probe(path: string): Promise<ProbeInfo> {
  const { stdout } = await run(ffprobePath, [
    '-v',
    'error',
    '-select_streams',
    'a:0',
    '-show_entries',
    'stream=codec_name,sample_rate,channels,bits_per_sample,bits_per_raw_sample,duration',
    '-of',
    'json',
    path,
  ]);
  const stream = (JSON.parse(stdout) as { streams?: FfprobeStream[] }).streams?.[0];
  if (!stream) throw new Error(`No audio stream found in ${path}`);
  const sampleRate = Number(stream.sample_rate);
  const channels = Number(stream.channels);
  if (!Number.isInteger(sampleRate) || sampleRate <= 0 || !Number.isInteger(channels) || channels <= 0) {
    throw new Error(`Could not read sample rate / channels of ${path}`);
  }
  const raw = Number(stream.bits_per_raw_sample);
  const bits = stream.bits_per_sample ?? 0;
  const bitDepth: BitDepth = raw === 24 || (!raw && bits === 24) ? 24 : 16;
  const duration = Number(stream.duration);
  return {
    codec: stream.codec_name ?? 'unknown',
    sampleRate,
    channels,
    bitDepth,
    durationSec: Number.isFinite(duration) ? duration : null,
  };
}

export function pcmFormat(bitDepth: BitDepth): { codec: string; format: string } {
  return bitDepth === 24 ? { codec: 'pcm_s24le', format: 's24le' } : { codec: 'pcm_s16le', format: 's16le' };
}

/**
 * Decode the source's first audio stream once into the PCM WAV cache (spec Â§7 step 2).
 * Keeps the source's sample rate and channel count; RF64 is used automatically past 4 GB.
 */
export async function decodeToCache(sourcePath: string, wavPath: string, bitDepth: BitDepth): Promise<void> {
  await mkdir(dirname(wavPath), { recursive: true });
  await run(ffmpegPath, [
    '-hide_banner',
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-i',
    sourcePath,
    '-map',
    '0:a:0',
    '-c:a',
    pcmFormat(bitDepth).codec,
    '-rf64',
    'auto',
    wavPath,
  ]);
}
