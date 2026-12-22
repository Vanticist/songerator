/**
 * Optional one-file export (FR-14): the whole album as one continuous ALAC .m4a with a
 * chapter per track, plus a CUE sheet for the same file. For players that prefer one file.
 *
 * The audio is exactly the album's tracks played in order (same fades, excluded segments
 * left out), so it is checked the same way: decoded and compared sample by sample.
 * It goes in its own folder so it is never imported into Apple Music next to the tracks.
 */
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { albumTags, encodeAlac, trackPcm } from './exporter.js';
import { buildExportPlan, type ExportPlan } from './exportPlan.js';
import { ffprobePath, run } from './ffmpeg.js';
import { writeCue } from './markersIO.js';
import type { Marker } from './model.js';
import { MAX_PATH, sanitizeName, truncateName } from './paths.js';
import type { Project } from './project.js';
import { decodeToPcm } from './verify.js';
import { readWavInfo, type WavInfo } from './wav.js';

export interface Chapter {
  title: string;
  /** Start and end in the continuous file, in samples. */
  start: number;
  end: number;
}

export interface ChapterPlan {
  dir: string;
  audioPath: string;
  cuePath: string;
  chapters: Chapter[];
  album: ExportPlan;
}

/**
 * m4a: music players (VLC, foobar2000, mpv) show the chapters.
 * m4b: the same format marked as an audiobook, so Apple Books and audiobook players list it
 * as one item with chapters and remember where you stopped.
 */
export type OneFileFormat = 'm4a' | 'm4b';

export function buildChapterPlan(project: Project, outDir: string, format: OneFileFormat = 'm4a'): ChapterPlan {
  const album = buildExportPlan(project, outDir);
  // "<Album Title> (one file)" next to the album folder.
  const dir = `${album.albumDir} (one file)`;
  const ext = `.${format}`;
  const room = MAX_PATH - dir.length - 1 - ext.length;
  if (room < 8) throw new Error(`Export folder path is too long for Windows: ${dir}`);
  const stem = truncateName(sanitizeName(project.album.title, 'Untitled Album'), room);
  let pos = 0;
  const chapters = album.tracks.map((t) => {
    const c = { title: t.title, start: pos, end: pos + (t.end - t.start) };
    pos = c.end;
    return c;
  });
  return { dir, audioPath: join(dir, `${stem}${ext}`), cuePath: join(dir, `${stem}.cue`), chapters, album };
}

/** ffmpeg's FFMETADATA format: chapters in sample units. */
function ffmetadata(chapters: Chapter[], sampleRate: number): string {
  const esc = (s: string) => s.replace(/[=;#\\\n]/g, (c) => `\\${c}`);
  return ';FFMETADATA1\n' + chapters.map((c) => `[CHAPTER]\nTIMEBASE=1/${sampleRate}\nSTART=${c.start}\nEND=${c.end}\ntitle=${esc(c.title)}\n`).join('');
}

async function* albumPcm(wav: WavInfo, plan: ExportPlan): AsyncGenerator<Buffer> {
  for (const t of plan.tracks) yield* trackPcm(wav, plan, t);
}

export interface ChapterExportResult {
  plan: ChapterPlan;
  /** Samples in the file; equals the album's total. */
  samples: number;
  sha256: string;
}

/** Read chapter start times (seconds) and titles back from a file. */
export async function readChapters(path: string): Promise<{ start: number; end: number; title: string }[]> {
  const { stdout } = await run(ffprobePath, ['-v', 'error', '-show_chapters', '-of', 'json', path]);
  const j = JSON.parse(stdout) as { chapters?: { start_time: string; end_time: string; tags?: { title?: string } }[] };
  return (j.chapters ?? []).map((c) => ({ start: Number(c.start_time), end: Number(c.end_time), title: c.tags?.title ?? '' }));
}

/**
 * Write the continuous file and its CUE sheet, then verify: the decoded audio must equal the
 * album's tracks back to back, and there must be one chapter per track at the right time.
 */
export async function exportChapterFile(
  project: Project,
  outDir: string,
  opts: { format?: OneFileFormat; onProgress?: (fraction: number) => void } = {},
): Promise<ChapterExportResult> {
  const wav = await readWavInfo(project.cache.wav);
  const format = opts.format ?? 'm4a';
  const plan = buildChapterPlan(project, outDir, format);
  const sr = wav.sampleRate;
  await mkdir(plan.dir, { recursive: true });
  const metaPath = join(plan.dir, '.chapters.ffmeta');
  await writeFile(metaPath, ffmetadata(plan.chapters, sr), 'utf8');

  const total = plan.album.totalSamples;
  let sent = 0;
  async function* withProgress(): AsyncGenerator<Buffer> {
    for await (const b of albumPcm(wav, plan.album)) {
      sent += b.length / wav.blockAlign;
      opts.onProgress?.(sent / total);
      yield b;
    }
  }
  try {
    await encodeAlac(project, wav, withProgress(), {
      extraInputs: [['-f', 'ffmetadata', '-i', metaPath]],
      extraOutput: ['-map_chapters', '1'],
      // Chapter titles come with the metadata of the chapters input (which has no global tags).
      metadataFrom: 1,
      tags: {
        title: project.album.title || 'Untitled Album',
        artist: project.album.albumArtist,
        ...albumTags(project),
        // iTunes media kind (stik) 2 = audiobook.
        ...(format === 'm4b' ? { media_type: '2' } : {}),
      },
      path: plan.audioPath,
      what: 'Encoding the one-file album',
    });
  } finally {
    await rm(metaPath, { force: true });
  }

  // CUE sheet for the same file, times in its own timeline.
  const cueMarkers: Marker[] = plan.chapters.map((c, i) => ({
    id: `c${i}`,
    sample: c.start,
    title: c.title,
    artist: plan.album.tracks[i]!.artist === project.album.albumArtist ? null : plan.album.tracks[i]!.artist,
    excluded: false,
    origin: 'user',
  }));
  const fileName = plan.audioPath.split(/[\\/]/).pop()!;
  await writeFile(plan.cuePath, '\uFEFF' + writeCue(cueMarkers, sr, project.album, fileName), 'utf8');

  // Verify the audio: decoded bytes must equal the expected stream exactly.
  const expected = albumPcm(wav, plan.album)[Symbol.asyncIterator]();
  let want: Buffer = Buffer.alloc(0);
  let compared = 0;
  // Assigned inside the read callback, which TypeScript's narrowing does not see.
  let mismatch = null as number | null;
  const hash = createHash('sha256');
  try {
    await decodeToPcm(plan.audioPath, project.source.bitDepth, async (chunk) => {
      hash.update(chunk);
      let off = 0;
      while (off < chunk.length) {
        if (!want.length) {
          const n = await expected.next();
          if (n.done) {
            mismatch ??= compared / wav.blockAlign;
            return;
          }
          want = n.value;
        }
        const len = Math.min(want.length, chunk.length - off);
        if (mismatch === null && !chunk.subarray(off, off + len).equals(want.subarray(0, len))) mismatch = compared / wav.blockAlign;
        want = want.subarray(len);
        off += len;
        compared += len;
      }
    });
  } finally {
    // Finish the generator so it closes the cache file now, not at garbage collection.
    await expected.return?.(undefined);
  }
  const samples = compared / wav.blockAlign;
  if (mismatch !== null || samples !== total) {
    throw new Error(
      `One-file export failed verification: ${samples} of ${total} samples decoded${mismatch !== null ? `, first difference at sample ${mismatch}` : ''}`,
    );
  }

  // Verify the chapters: one per track, starting within 1 ms of the track.
  const got = await readChapters(plan.audioPath);
  if (got.length !== plan.chapters.length) throw new Error(`Expected ${plan.chapters.length} chapters, the file has ${got.length}`);
  got.forEach((c, i) => {
    const want = plan.chapters[i]!;
    if (Math.abs(c.start - want.start / sr) > 0.001 || c.title !== want.title) {
      throw new Error(`Chapter ${i + 1} is "${c.title}" at ${c.start}s, expected "${want.title}" at ${want.start / sr}s`);
    }
  });
  return { plan, samples, sha256: hash.digest('hex') };
}
