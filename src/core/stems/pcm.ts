/** A stretch of the recording as planar stereo float samples at the stem model's rate, via ffmpeg. */
import { spawnFfmpeg, waitForExit } from '../ffmpeg.js';
import type { WavInfo } from '../wav.js';
import { STEMS_SAMPLE_RATE } from './types.js';

export async function readStereo(wav: WavInfo, startSec: number, durSec: number): Promise<{ planar: Float32Array; frames: number }> {
  const p = spawnFfmpeg([
    '-v',
    'error',
    '-ss',
    startSec.toFixed(6),
    '-t',
    durSec.toFixed(6),
    '-i',
    wav.path,
    // Mono recordings become two equal channels; more than two are folded down to stereo.
    '-ac',
    '2',
    '-af',
    `aresample=${STEMS_SAMPLE_RATE}`,
    '-f',
    'f32le',
    'pipe:1',
  ]);
  const chunks: Buffer[] = [];
  p.stdout.on('data', (d: Buffer) => chunks.push(d));
  await waitForExit(p, 'Reading audio for stems');
  const buf = Buffer.concat(chunks);
  const inter = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength - (buf.byteLength % 8)));
  const frames = inter.length / 2;
  const planar = new Float32Array(inter.length);
  for (let i = 0; i < frames; i++) {
    planar[i] = inter[2 * i]!;
    planar[frames + i] = inter[2 * i + 1]!;
  }
  return { planar, frames };
}
