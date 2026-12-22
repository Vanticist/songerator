/** A stretch of the recording as mono float samples at 22050 Hz (what both models take), via ffmpeg. */
import { spawnFfmpeg, waitForExit } from '../ffmpeg.js';
import type { WavInfo } from '../wav.js';
import { JAM_SAMPLE_RATE } from './engines.js';

export function readMono22k(wav: WavInfo, startSec: number, durSec: number): Promise<Float32Array> {
  return readMix22k(
    wav.path,
    Array.from({ length: wav.channels }, () => 1 / wav.channels),
    startSec,
    durSec,
  );
}

/**
 * A song's instruments without vocals and drums (milestone 16), from its 12-channel stems file
 * (stems/types.ts STEMS order): bass, guitar, piano and other summed (together they are the
 * mix without vocals and drums), left and right averaged.
 */
export function readInstruments22k(stemsPath: string, startSec: number, durSec: number): Promise<Float32Array> {
  const gains = [0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
  return readMix22k(stemsPath, gains, startSec, durSec);
}

/** Channels mixed to mono with these gains, at the models' rate. */
async function readMix22k(path: string, gains: readonly number[], startSec: number, durSec: number): Promise<Float32Array> {
  const mix = gains
    .map((g, i) => [g, i] as const)
    .filter(([g]) => g !== 0)
    .map(([g, i]) => `${g.toFixed(6)}*c${i}`)
    .join('+');
  const p = spawnFfmpeg([
    '-v',
    'error',
    '-ss',
    startSec.toFixed(3),
    '-t',
    durSec.toFixed(3),
    '-i',
    path,
    // Average the channels (as both models were trained), then resample.
    '-af',
    `pan=mono|c0=${mix},aresample=${JAM_SAMPLE_RATE}`,
    '-f',
    'f32le',
    'pipe:1',
  ]);
  const chunks: Buffer[] = [];
  p.stdout.on('data', (d: Buffer) => chunks.push(d));
  await waitForExit(p, 'Reading audio for Jam mode');
  const buf = Buffer.concat(chunks);
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength - (buf.byteLength % 4)));
}
