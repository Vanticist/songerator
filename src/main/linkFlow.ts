/**
 * "Open link…" (milestone 7), for the main process.
 * The renderer drives the steps: probe → download → open (the usual open flow) → apply.
 */
import { downloadLink, LinkError, probeLink, type LinkInfo } from '../core/linkImport.js';
import type { Session } from '../core/session.js';
import type { ToolId } from '../core/tools.js';

import { downloadController, message, tools } from './toolsFlow.js';

export type LinkResult<T> = ({ ok: true } & T) | { ok: false; error: string; needsTool?: ToolId; maybeOutdated?: boolean };

export async function probe(url: string): Promise<LinkResult<{ info: LinkInfo }>> {
  const ytdlp = await tools().path('yt-dlp');
  if (!ytdlp) return { ok: false, error: 'yt-dlp is needed to open links', needsTool: 'yt-dlp' };
  const c = downloadController();
  try {
    return { ok: true, info: await probeLink(ytdlp, url, c.signal) };
  } catch (e) {
    return { ok: false, error: message(e), maybeOutdated: e instanceof LinkError && e.maybeOutdated };
  }
}

export async function download(url: string, dir: string, onProgress: (f: number) => void): Promise<LinkResult<{ audio: string; thumbnail: string | null }>> {
  const ytdlp = await tools().path('yt-dlp');
  if (!ytdlp) return { ok: false, error: 'yt-dlp is needed to open links', needsTool: 'yt-dlp' };
  const c = downloadController();
  try {
    const r = await downloadLink(ytdlp, url, dir, { onProgress, signal: c.signal });
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: c.signal.aborted ? 'Cancelled' : message(e), maybeOutdated: e instanceof LinkError && e.maybeOutdated };
  }
}

/**
 * Fill a freshly created project from the link: album details, the video's chapters (or
 * description tracklist) as markers, and the thumbnail as cover. Projects that already have
 * markers or an album title are left alone, so reopening never overwrites the user's work.
 */
export async function applyLink(
  s: Session,
  info: LinkInfo,
  thumbnail: string | null,
  opts: { details: boolean; markers: boolean },
): Promise<{ applied: string[] }> {
  const p = s.project;
  if (p.markers.length > 1 || p.album.title) return { applied: [] };
  const applied: string[] = [];
  if (opts.details) {
    s.album.updateMetadata({ title: info.title, albumArtist: info.channel ?? '', year: info.year }, [], 'Details from the link');
    applied.push('album details');
    if (thumbnail) {
      try {
        await s.album.setCover(thumbnail);
        applied.push('cover art');
      } catch {
        /* an odd thumbnail format is not worth failing for */
      }
    }
  }
  if (opts.markers && info.markers.length) {
    const r = await s.imports.apply(
      { markers: info.markers, album: {} },
      { mode: 'replace', label: info.markersFrom === 'chapters' ? 'Chapters from the video' : 'Tracklist from the description' },
    );
    applied.push(`${r.imported} markers`);
  }
  return { applied };
}
