/**
 * One-call pipeline used by the command line and the acceptance tests:
 * open source → place markers (snapped) → save project → export ALAC → verify.
 */
import { mkdir } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { exportAlbum, type ExportOptions, type ExportResult } from './exporter.js';
import { openSource } from './open.js';
import { sanitizeName } from './paths.js';
import { addMarker, saveProject, secondsToSample, updateMarker, type AlbumInfo, type Project } from './project.js';
import { snapToZeroCrossing } from './snap.js';

export interface SplitOptions extends ExportOptions {
  source: string;
  outDir: string;
  /** Where the WAV cache goes. Default: <outDir>/<source name>.cache */
  cacheDir?: string;
  /** Start times of tracks 2..N in seconds (track 1 always starts at 0). */
  markers: number[];
  /** Titles for tracks 1..N. */
  titles?: string[];
  album?: Partial<AlbumInfo>;
  /** Snap markers to zero crossings. Default true (FR-05). */
  snap?: boolean;
}

export interface PlacedMarker {
  requested: number;
  sample: number;
  snapped: boolean;
}

export interface SplitResult {
  project: Project;
  projectPath: string;
  placed: PlacedMarker[];
  export: ExportResult;
}

export async function splitSource(opts: SplitOptions): Promise<SplitResult> {
  const outDir = resolve(opts.outDir);
  const stem = sanitizeName(basename(opts.source, extname(opts.source)));
  const cacheDir = opts.cacheDir ?? join(outDir, `${stem}.cache`);
  await mkdir(outDir, { recursive: true });

  const opened = await openSource(opts.source, cacheDir, opts.album);
  const wav = opened.wav;
  let project = opts.snap === false ? { ...opened.project, settings: { ...opened.project.settings, snapToZeroCrossing: false } } : opened.project;

  const placed: PlacedMarker[] = [];
  for (const seconds of [...opts.markers].sort((a, b) => a - b)) {
    const requested = secondsToSample(seconds, wav.sampleRate);
    const s = project.settings.snapToZeroCrossing
      ? await snapToZeroCrossing(wav, requested, project.settings.snapWindowMs)
      : { sample: requested, snapped: false };
    project = addMarker(project, { sample: s.sample, origin: 'user' });
    placed.push({ requested, sample: s.sample, snapped: s.snapped });
  }
  opts.titles?.forEach((title, i) => {
    const m = project.markers[i];
    if (m) project = updateMarker(project, m.id, { title });
  });

  const projectPath = join(outDir, `${stem}.csproj.json`);
  await saveProject(project, projectPath);
  const result = await exportAlbum(project, outDir, opts);
  return { project, projectPath, placed, export: result };
}
