/**
 * ALAC export (FR-12, spec §7 "On export"). Each track's exact sample range is streamed
 * from the WAV cache into ffmpeg; fades are applied in memory on album edges only.
 * The source file is never opened for writing.
 */
import { once } from 'node:events';
import { access, mkdir, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { applyFades } from './fade.js';
import { buildExportPlan, type ExportPlan, type PlannedTrack } from './exportPlan.js';
import { pcmFormat, spawnFfmpeg, waitForExit } from './ffmpeg.js';
import { hasGaplessFlag } from './mp4.js';
import { samePath } from './paths.js';
import { defaultConcurrency, mapPool } from './pool.js';
import type { Project } from './project.js';
import { verifyExport, type VerifyResult } from './verify.js';
import { readWavInfo, streamFrames, type WavInfo } from './wav.js';

export interface ExportOptions {
  /** Replace tracks that already exist in the album folder. Default false. */
  overwrite?: boolean;
  /** Skip the decode-and-compare check. Default false; only for diagnostics. */
  skipVerify?: boolean;
  /** ffmpeg processes to run at once (default: half the CPU cores, at most 6). */
  concurrency?: number;
  onProgress?: (event: ExportProgress) => void;
}

export type ExportProgress =
  | { phase: 'encoding' | 'encoded'; track: PlannedTrack; done: number; total: number }
  | { phase: 'verifying' | 'verified'; track: PlannedTrack; done: number; total: number };

export interface ExportResult {
  plan: ExportPlan;
  files: string[];
  verification: VerifyResult | null;
}

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** Album-level tags shared by every exported file. */
export function albumTags(project: Project): Record<string, string> {
  const { album } = project;
  const tags: Record<string, string> = { album: album.title, album_artist: album.albumArtist };
  if (album.year != null) tags.date = String(album.year);
  if (album.genre) tags.genre = album.genre;
  return tags;
}

function trackTags(project: Project, track: PlannedTrack): Record<string, string> {
  const tags: Record<string, string> = {
    title: track.title,
    artist: track.artist,
    ...albumTags(project),
    track: `${track.trackNumber}/${track.trackTotal}`,
    disc: '1/1',
    gapless_playback: '1',
  };
  if (track.comment) tags.comment = track.comment;
  return tags;
}

export interface AlacEncode {
  /** Extra ffmpeg inputs after the PCM pipe (input 0) and before the cover art. */
  extraInputs?: string[][];
  /** Extra output options, e.g. chapter mapping. */
  extraOutput?: string[];
  /** Input to copy metadata (and chapter titles) from; default none. */
  metadataFrom?: number;
  tags: Record<string, string>;
  /** Final path; ffmpeg writes `<path>.part` and it is renamed when complete. */
  path: string;
  /** For error messages. */
  what: string;
}

/**
 * Encode PCM from the WAV cache to an ALAC .m4a: the frames come from `chunks` (already
 * faded), cover art is attached when the project has one, and the file only appears under
 * its final name once ffmpeg has finished.
 */
export async function encodeAlac(project: Project, wav: WavInfo, chunks: AsyncIterable<Buffer>, enc: AlacEncode): Promise<void> {
  const { format } = pcmFormat(project.source.bitDepth);
  const cover = project.album.coverArt;
  const extra = enc.extraInputs ?? [];
  const coverIndex = 1 + extra.length;
  const tmpPath = `${enc.path}.part`;
  const args = [
    '-v',
    'error',
    '-y',
    '-f',
    format,
    '-ar',
    String(wav.sampleRate),
    '-ac',
    String(wav.channels),
    '-i',
    'pipe:0',
    ...extra.flat(),
    ...(cover ? ['-i', cover] : []),
    '-map',
    '0:a',
    ...(cover ? ['-map', `${coverIndex}:v`, '-c:v', 'copy', '-disposition:v', 'attached_pic'] : []),
    '-c:a',
    'alac',
    // s32p makes ffmpeg's ALAC encoder write 24-bit; s16p writes 16-bit (NFR-04).
    '-sample_fmt',
    project.source.bitDepth === 24 ? 's32p' : 's16p',
    '-map_metadata',
    String(enc.metadataFrom ?? -1),
    ...(enc.extraOutput ?? []),
    ...Object.entries(enc.tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]),
    '-f',
    'ipod',
    tmpPath,
  ];
  const child = spawnFfmpeg(args);
  const exited = waitForExit(child, enc.what);
  exited.catch(() => {
    /* observed below; this only prevents an unhandled rejection if we bail out first */
  });
  child.stdin.on('error', () => {
    /* ffmpeg died early; waitForExit reports why */
  });
  try {
    for await (const data of chunks) {
      if (!child.stdin.write(data)) await Promise.race([once(child.stdin, 'drain'), exited]);
    }
    child.stdin.end();
    await exited;
  } catch (e) {
    child.kill();
    await rm(tmpPath, { force: true });
    throw e;
  }
  await rename(tmpPath, enc.path);
}

/** A track's frames from the cache, with its edge fades applied. */
export async function* trackPcm(wav: WavInfo, plan: ExportPlan, track: PlannedTrack): AsyncGenerator<Buffer> {
  for await (const { firstFrame, data } of streamFrames(wav, track.start, track.end)) {
    applyFades(data, firstFrame, track, plan.fadeSamples, wav);
    yield data;
  }
}

function encodeTrack(project: Project, wav: WavInfo, plan: ExportPlan, track: PlannedTrack): Promise<void> {
  return encodeAlac(project, wav, trackPcm(wav, plan, track), {
    tags: trackTags(project, track),
    path: track.path,
    what: `Encoding "${track.fileName}"`,
  });
}

/** Export every non-excluded segment as a tagged ALAC .m4a, then verify the result sample by sample. */
export async function exportAlbum(project: Project, outDir: string, opts: ExportOptions = {}): Promise<ExportResult> {
  const wav = await readWavInfo(project.cache.wav);
  if (wav.totalSamples !== project.source.totalSamples) {
    throw new ExportError('The WAV cache does not match the project (sample count differs); reopen the source');
  }
  const plan = buildExportPlan(project, outDir);

  for (const t of plan.tracks) {
    if (samePath(t.path, project.source.path) || samePath(t.path, project.cache.wav)) {
      throw new ExportError(`Export would overwrite the source or its cache: ${t.path}`);
    }
    if (!opts.overwrite && (await exists(t.path))) {
      throw new ExportError(`${t.path} already exists (use overwrite to replace it)`);
    }
  }
  if (project.album.coverArt && !(await exists(resolve(project.album.coverArt)))) {
    throw new ExportError(`Cover art not found: ${project.album.coverArt}`);
  }

  await mkdir(plan.albumDir, { recursive: true });
  const total = plan.tracks.length;
  const concurrency = opts.concurrency ?? defaultConcurrency();
  let encoded = 0;
  const files = await mapPool(plan.tracks, concurrency, async (track) => {
    opts.onProgress?.({ phase: 'encoding', track, done: encoded, total });
    await encodeTrack(project, wav, plan, track);
    if (!(await hasGaplessFlag(track.path))) {
      // Spec §7 step 4 falls back to AtomicParsley here; ffmpeg writes pgap itself, so this should not happen.
      throw new ExportError(`${track.fileName}: the gapless flag (pgap) was not written`);
    }
    opts.onProgress?.({ phase: 'encoded', track, done: ++encoded, total });
    return track.path;
  });

  let verified = 0;
  const verification = opts.skipVerify
    ? null
    : await verifyExport(plan, wav, project.source.bitDepth, {
        concurrency,
        onTrack: (track) => opts.onProgress?.({ phase: 'verified', track, done: ++verified, total }),
      });
  if (verification && !verification.ok) {
    throw new ExportError(`Export verification failed:\n${verification.problems.join('\n')}`);
  }
  return { plan, files, verification };
}
