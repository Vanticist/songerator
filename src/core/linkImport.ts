/**
 * Open a recording from a link (YouTube and the other sites yt-dlp supports). Reads the
 * video's details first, so the user can see what they are getting, then downloads the
 * best audio stream as it is (no re-encoding: the app decodes it once like any file).
 *
 * The video's chapters, or a tracklist in its description, become markers; its title,
 * channel and date fill the album; its thumbnail becomes the cover.
 */
import { spawn } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ffmpegPath } from './ffmpeg.js';
import { parseTracklist, type ImportedMarker } from './markersIO.js';

export interface LinkInfo {
  id: string;
  url: string;
  title: string;
  /** Channel or uploader. */
  channel: string | null;
  /** From the upload date. */
  year: number | null;
  durationSec: number | null;
  /** The video's own chapters, or a tracklist found in its description. */
  markers: ImportedMarker[];
  markersFrom: 'chapters' | 'description' | null;
  thumbnail: string | null;
  site: string;
  /** Live streams cannot be downloaded until they end. */
  isLive: boolean;
}

interface YtJson {
  id: string;
  title?: string;
  webpage_url?: string;
  original_url?: string;
  channel?: string;
  uploader?: string;
  artist?: string;
  upload_date?: string;
  release_year?: number;
  duration?: number;
  chapters?: { start_time: number; end_time: number; title: string }[] | null;
  description?: string;
  thumbnail?: string;
  extractor_key?: string;
  is_live?: boolean;
  _type?: string;
}

export class LinkError extends Error {
  constructor(
    message: string,
    /** True when updating yt-dlp might fix it (the site changed). */
    readonly maybeOutdated = false,
  ) {
    super(message);
    this.name = 'LinkError';
  }
}

function runYtDlp(ytdlp: string, args: string[], onLine?: (line: string) => void, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    // yt-dlp is Python: make it print UTF-8, not the Windows code page, so paths with any
    // characters survive.
    const env = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
    const p = spawn(ytdlp, ['--encoding', 'utf-8', ...args], { windowsHide: true, signal, env });
    let out = '';
    let err = '';
    let partial = '';
    p.stdout.on('data', (d: Buffer) => {
      const s = d.toString('utf8');
      out += s;
      if (onLine) {
        const lines = (partial + s).split(/\r?\n|\r/);
        partial = lines.pop() ?? '';
        lines.forEach(onLine);
      }
    });
    p.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    p.on('error', (e) => reject(e.name === 'AbortError' ? new LinkError('Cancelled') : e));
    p.on('exit', (code) => {
      if (code === 0) return resolve(out);
      const msg =
        err
          .split(/\r?\n/)
          .filter((l) => l.startsWith('ERROR'))
          .join('\n') ||
        err.trim() ||
        `yt-dlp exited with code ${code}`;
      const clean = msg.replace(/^ERROR:\s*/gm, '');
      // Unsupported URLs and missing videos are not fixed by an update; extractor errors may be.
      const outdated = !/Unsupported URL|Video unavailable|Private video|not a valid URL|HTTP Error 404|members-only|Sign in/i.test(clean);
      reject(new LinkError(clean, outdated));
    });
  });
}

/** Tracklist in a description: only when at least 3 lines have timestamps, starting near 0. */
export function tracklistFromDescription(description: string, durationSec: number | null): ImportedMarker[] {
  const parsed = parseTracklist(description).markers.filter((m) => durationSec === null || m.seconds < durationSec);
  if (parsed.length < 3) return [];
  // Timestamps must increase: anything else is probably not a tracklist.
  for (let i = 1; i < parsed.length; i++) if (parsed[i]!.seconds <= parsed[i - 1]!.seconds) return [];
  if (parsed[0]!.seconds > 120) return [];
  return parsed;
}

export function infoFromJson(j: YtJson): LinkInfo {
  const duration = typeof j.duration === 'number' ? j.duration : null;
  let markers: ImportedMarker[] = [];
  let markersFrom: LinkInfo['markersFrom'] = null;
  if (j.chapters && j.chapters.length >= 2) {
    markers = j.chapters.map((c) => ({ seconds: c.start_time, title: c.title.trim() }));
    markersFrom = 'chapters';
  } else if (j.description) {
    markers = tracklistFromDescription(j.description, duration);
    if (markers.length) markersFrom = 'description';
  }
  const year = j.release_year ?? (j.upload_date && /^\d{8}$/.test(j.upload_date) ? Number(j.upload_date.slice(0, 4)) : null);
  return {
    id: j.id,
    url: j.webpage_url ?? j.original_url ?? '',
    title: j.title ?? j.id,
    channel: j.artist ?? j.channel ?? j.uploader ?? null,
    year,
    durationSec: duration,
    markers,
    markersFrom,
    thumbnail: j.thumbnail ?? null,
    site: j.extractor_key ?? 'Web',
    isLive: !!j.is_live,
  };
}

/** Read a link's details without downloading. Playlists are refused: one recording at a time. */
export async function probeLink(ytdlp: string, url: string, signal?: AbortSignal): Promise<LinkInfo> {
  if (!/^https?:\/\/\S+$/i.test(url.trim())) throw new LinkError('That is not a web link (it should start with https://)');
  const out = await runYtDlp(ytdlp, ['-J', '--no-playlist', '--no-warnings', '--', url.trim()], undefined, signal);
  const j = JSON.parse(out) as YtJson;
  if (j._type === 'playlist') throw new LinkError('That link is a playlist; open one video at a time');
  return infoFromJson(j);
}

export interface DownloadedLink {
  audio: string;
  thumbnail: string | null;
}

/**
 * Download the best audio stream (and the thumbnail as JPEG) into `dir`. Progress is a
 * fraction from 0 to 1.
 */
export async function downloadLink(
  ytdlp: string,
  url: string,
  dir: string,
  opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<DownloadedLink> {
  await mkdir(dir, { recursive: true });
  let audio: string | null = null;
  await runYtDlp(
    ytdlp,
    [
      '--no-playlist',
      '--no-warnings',
      '-f',
      'bestaudio/best',
      '--windows-filenames',
      '--trim-filenames',
      '120',
      '-o',
      join(dir, '%(title)s [%(id)s].%(ext)s'),
      '--ffmpeg-location',
      dirname(ffmpegPath),
      '--write-thumbnail',
      '--convert-thumbnails',
      'jpg',
      // --print implies --quiet, which hides progress; --progress shows it anyway.
      '--newline',
      '--progress',
      '--progress-template',
      'download:CSPROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
      '--print',
      'after_move:CSFILE %(filepath)s',
      '--',
      url.trim(),
    ],
    (line) => {
      const p = /^CSPROGRESS (\S+) (\S+) (\S+)/.exec(line);
      if (p) {
        const got = Number(p[1]);
        const total = Number(p[2]) || Number(p[3]);
        if (got && total) opts.onProgress?.(Math.min(1, got / total));
      }
      const f = /^CSFILE (.+)$/.exec(line);
      if (f) audio = f[1]!.trim();
    },
    opts.signal,
  );
  if (!audio) throw new LinkError('yt-dlp did not report the downloaded file');
  const file: string = audio;
  const stem = file.replace(/\.[^.\\/]+$/, '');
  const thumb = (await readdir(dirname(file))).find((f) => join(dirname(file), f).startsWith(stem) && /\.jpe?g$/i.test(f));
  return { audio: file, thumbnail: thumb ? join(dirname(file), thumb) : null };
}

/** Update an installed yt-dlp in place (`yt-dlp -U`). Returns its message. */
export async function updateYtDlp(ytdlp: string): Promise<string> {
  return (await runYtDlp(ytdlp, ['-U'])).trim();
}
