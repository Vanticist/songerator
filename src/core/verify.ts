/**
 * Post-export check (NFR-01, AT-03): decode every exported file back to PCM and compare it,
 * sample by sample, with the same range of the WAV cache. The only difference allowed is
 * the edge fades, and those must match exactly what the exporter applied.
 */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { applyFades } from './fade.js';
import type { ExportPlan, PlannedTrack } from './exportPlan.js';
import { pcmFormat, probe, spawnFfmpeg, waitForExit, type BitDepth } from './ffmpeg.js';
import { frameOffset, type WavInfo } from './wav.js';
import { mapPool } from './pool.js';

export interface TrackCheck {
  path: string;
  expectedSamples: number;
  decodedSamples: number;
  /** First frame (relative to the track) that differs, or null. */
  firstMismatch: number | null;
}

export interface VerifyResult {
  ok: boolean;
  /** Sum of the included segments' lengths. */
  expectedTotal: number;
  /** Sum of the decoded tracks' lengths. */
  decodedTotal: number;
  /** sha256 over the per-track sha256s (decoded audio, and expected PCM = cache with fades), in track order. */
  decodedSha256: string;
  expectedSha256: string;
  tracks: TrackCheck[];
  problems: string[];
}

/** Decode an exported file to raw PCM and stream it to `onChunk`. */
export async function decodeToPcm(path: string, bitDepth: BitDepth, onChunk: (b: Buffer) => void | Promise<void>): Promise<void> {
  const { codec, format } = pcmFormat(bitDepth);
  const child = spawnFfmpeg(['-v', 'error', '-i', path, '-map', '0:a:0', '-c:a', codec, '-f', format, 'pipe:1']);
  const exited = waitForExit(child, `Decoding ${path}`);
  exited.catch(() => {});
  for await (const chunk of child.stdout) await onChunk(chunk as Buffer);
  await exited;
}

async function checkTrack(
  plan: ExportPlan,
  track: PlannedTrack,
  wav: WavInfo,
  bitDepth: BitDepth,
): Promise<TrackCheck & { decodedSha256: string; expectedSha256: string }> {
  const decodedHash = createHash('sha256');
  const expectedHash = createHash('sha256');
  const expectedSamples = track.end - track.start;
  const fh = await open(wav.path, 'r');
  let pending: Buffer = Buffer.alloc(0);
  let decoded = 0; // frames compared so far
  let firstMismatch: number | null = null;
  try {
    const compare = async (block: Buffer) => {
      decodedHash.update(block);
      const frames = block.length / wav.blockAlign;
      const inRange = Math.max(0, Math.min(frames, expectedSamples - decoded));
      const expected = Buffer.alloc(inRange * wav.blockAlign);
      if (inRange > 0) {
        await fh.read(expected, 0, expected.length, frameOffset(wav, track.start + decoded));
        applyFades(expected, track.start + decoded, track, plan.fadeSamples, wav);
        expectedHash.update(expected);
      }
      if (firstMismatch === null) {
        if (inRange < frames) firstMismatch = decoded + inRange; // decoded file is too long
        if (!block.subarray(0, expected.length).equals(expected)) {
          for (let f = 0; f < inRange; f++) {
            const a = f * wav.blockAlign;
            if (!block.subarray(a, a + wav.blockAlign).equals(expected.subarray(a, a + wav.blockAlign))) {
              firstMismatch = decoded + f;
              break;
            }
          }
        }
      }
      decoded += frames;
    };
    await decodeToPcm(track.path, bitDepth, async (chunk) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      const whole = pending.length - (pending.length % wav.blockAlign);
      if (whole > 0) {
        const block = pending.subarray(0, whole);
        pending = pending.subarray(whole);
        await compare(block);
      }
    });
    if (pending.length) throw new Error(`${track.path}: decoded PCM ends mid-frame`);
    if (decoded < expectedSamples && firstMismatch === null) firstMismatch = decoded; // too short
    return {
      path: track.path,
      expectedSamples,
      decodedSamples: decoded,
      firstMismatch,
      decodedSha256: decodedHash.digest('hex'),
      expectedSha256: expectedHash.digest('hex'),
    };
  } finally {
    await fh.close();
  }
}

export async function verifyExport(
  plan: ExportPlan,
  wav: WavInfo,
  bitDepth: BitDepth,
  opts: { concurrency?: number; onTrack?: (track: PlannedTrack) => void } = {},
): Promise<VerifyResult> {
  const problems: string[] = [];
  // Tracks are checked in parallel; the album hashes are hashes over the per-track hashes, in order.
  const checks = await mapPool(plan.tracks, opts.concurrency ?? 1, async (track) => {
    const info = await probe(track.path);
    const trackProblems: string[] = [];
    if (info.codec !== 'alac') trackProblems.push(`${track.fileName}: codec is ${info.codec}, not ALAC`);
    if (info.sampleRate !== wav.sampleRate) trackProblems.push(`${track.fileName}: sample rate ${info.sampleRate}, expected ${wav.sampleRate}`);
    if (info.channels !== wav.channels) trackProblems.push(`${track.fileName}: ${info.channels} channels, expected ${wav.channels}`);
    if (info.bitDepth !== bitDepth) trackProblems.push(`${track.fileName}: ${info.bitDepth}-bit, expected ${bitDepth}-bit`);
    const check = await checkTrack(plan, track, wav, bitDepth);
    if (check.decodedSamples !== check.expectedSamples) {
      trackProblems.push(`${track.fileName}: ${check.decodedSamples} samples, expected ${check.expectedSamples}`);
    } else if (check.firstMismatch !== null) {
      trackProblems.push(`${track.fileName}: audio differs from the source at sample ${check.firstMismatch} of the track`);
    }
    opts.onTrack?.(track);
    return { check, trackProblems };
  });

  const decodedHash = createHash('sha256');
  const expectedHash = createHash('sha256');
  const tracks: TrackCheck[] = [];
  for (const { check, trackProblems } of checks) {
    problems.push(...trackProblems);
    decodedHash.update(check.decodedSha256);
    expectedHash.update(check.expectedSha256);
    tracks.push({ path: check.path, expectedSamples: check.expectedSamples, decodedSamples: check.decodedSamples, firstMismatch: check.firstMismatch });
  }

  const decodedTotal = tracks.reduce((s, t) => s + t.decodedSamples, 0);
  if (decodedTotal !== plan.totalSamples) {
    problems.push(`Exported tracks add up to ${decodedTotal} samples, expected ${plan.totalSamples}`);
  }
  const decodedSha256 = decodedHash.digest('hex');
  const expectedSha256 = expectedHash.digest('hex');
  if (problems.length === 0 && decodedSha256 !== expectedSha256) problems.push('Hash of exported audio differs from the source');
  return { ok: problems.length === 0, expectedTotal: plan.totalSamples, decodedTotal, decodedSha256, expectedSha256, tracks, problems };
}
