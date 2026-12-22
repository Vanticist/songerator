/**
 * Export plan: which sample ranges become which files, where fades go, and what they are called.
 * Pure: no I/O, so it is easy to test.
 */
import { join, resolve } from 'node:path';
import { getSegments, type Project } from './project.js';
import { MAX_PATH, sanitizeName, truncateName } from './paths.js';

export interface PlannedTrack {
  trackNumber: number;
  trackTotal: number;
  markerId: string;
  /** First sample (inclusive) in the source/cache. */
  start: number;
  /** End sample (exclusive). */
  end: number;
  /** Fade in over the first fadeSamples samples: album start, or right after an excluded segment (NFR-03). */
  fadeIn: boolean;
  /** Fade out over the last fadeSamples samples: album end, or right before an excluded segment. */
  fadeOut: boolean;
  title: string;
  artist: string;
  comment: string | null;
  fileName: string;
  /** Absolute output path. */
  path: string;
}

export interface ExportPlan {
  albumDir: string;
  fadeSamples: number;
  tracks: PlannedTrack[];
  /** Sum of the included segments' lengths; the exported files must add up to exactly this (NFR-01). */
  totalSamples: number;
}

export function buildExportPlan(project: Project, outDir: string): ExportPlan {
  const { album, settings, source } = project;
  const segments = getSegments(project);
  const included = segments.filter((s) => !s.excluded);
  if (included.length === 0) throw new Error('Every segment is excluded: nothing to export');

  const artistDir = sanitizeName(album.albumArtist, 'Unknown Artist');
  const albumDir = resolve(join(outDir, artistDir, sanitizeName(album.title, 'Untitled Album')));
  const fadeSamples = Math.round((settings.edgeFadeMs * source.sampleRate) / 1000);
  const width = Math.max(2, String(included.length).length);

  const tracks = included.map((seg, i): PlannedTrack => {
    const n = i + 1;
    const title = seg.title.trim() || `Track ${n}`;
    const prefix = `${String(n).padStart(width, '0')} `;
    const ext = '.m4a';
    // Keep the full path under MAX_PATH by shortening the title part only.
    const room = MAX_PATH - (albumDir.length + 1) - prefix.length - ext.length;
    if (room < 1) throw new Error(`Export folder path is too long for Windows: ${albumDir}`);
    const fileName = `${prefix}${truncateName(sanitizeName(title), room)}${ext}`;
    const prev = segments[seg.index - 1];
    const next = segments[seg.index + 1];
    const length = seg.end - seg.start;
    if (length < 2 * fadeSamples) throw new Error(`Track ${n} is shorter than its fades`);
    return {
      trackNumber: n,
      trackTotal: included.length,
      markerId: seg.markerId,
      start: seg.start,
      end: seg.end,
      fadeIn: !prev || prev.excluded,
      fadeOut: !next || next.excluded,
      title,
      artist: seg.artist?.trim() || album.albumArtist,
      comment: seg.comment,
      fileName,
      path: join(albumDir, fileName),
    };
  });

  return {
    albumDir,
    fadeSamples,
    tracks,
    totalSamples: included.reduce((sum, s) => sum + (s.end - s.start), 0),
  };
}
