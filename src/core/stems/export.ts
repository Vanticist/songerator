/**
 * Exporting a track's stems as ALAC files (.m4a): each chosen stem on its own, and optionally
 * one mix with the mixer's gains (e.g. the song without its guitar, to play along to). One
 * ffmpeg run reads the stems file once and writes every output. The stems file is not changed.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { run, ffmpegPath } from '../ffmpeg.js';
import { sanitizeName } from '../paths.js';
import { STEMS, STEM_LABELS, type StemName } from './types.js';

export interface StemsExportRequest {
  stemsPath: string;
  /** The folder for this track's files (created if needed). */
  dir: string;
  title: string;
  artist: string;
  album: string;
  stems: readonly StemName[];
  /** Per-stem gains in STEMS order: also write "<title> (mix).m4a". */
  mix?: readonly number[];
}

const meta = (k: string, v: string) => ['-metadata', `${k}=${v}`];

export async function exportStems(r: StemsExportRequest): Promise<string[]> {
  await mkdir(r.dir, { recursive: true });
  const outs: { label: string; pan: string; path: string }[] = r.stems.map((s) => {
    const k = STEMS.indexOf(s);
    return { label: STEM_LABELS[s], pan: `pan=stereo|c0=c${2 * k}|c1=c${2 * k + 1}`, path: join(r.dir, `${sanitizeName(STEM_LABELS[s])}.m4a`) };
  });
  if (r.mix) {
    const side = (c: number) =>
      STEMS.map((_, k) => [r.mix![k]!, 2 * k + c] as const)
        .filter(([g]) => g > 0)
        .map(([g, ch]) => `${g.toFixed(4)}*c${ch}`)
        .join('+') || '0*c0';
    outs.push({ label: 'mix', pan: `pan=stereo|c0=${side(0)}|c1=${side(1)}`, path: join(r.dir, `${sanitizeName(`${r.title} (mix)`)}.m4a`) });
  }
  if (!outs.length) return [];
  const graph = [`[0:a]asplit=${outs.length}${outs.map((_, i) => `[i${i}]`).join('')}`, ...outs.map((o, i) => `[i${i}]${o.pan}[o${i}]`)].join(';');
  const args = ['-v', 'error', '-y', '-i', r.stemsPath, '-filter_complex', graph];
  outs.forEach((o, i) =>
    args.push(
      '-map',
      `[o${i}]`,
      '-c:a',
      'alac',
      ...meta('title', o.label === 'mix' ? `${r.title} (mix)` : `${r.title} (${o.label})`),
      ...meta('artist', r.artist),
      ...meta('album', r.album),
      o.path,
    ),
  );
  await run(ffmpegPath, args);
  return outs.map((o) => o.path);
}
