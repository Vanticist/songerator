/**
 * Serves the cache WAV (sg-media://audio/…) to the renderer's <audio> element, with HTTP
 * Range support so seeking in a multi-gigabyte file is instant, and the cover image
 * (sg-media://cover/…), and a track's stems (sg-media://stems/<trackId>).
 */
import { protocol } from 'electron';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

export const MEDIA_SCHEME = 'sg-media';

/** Must run before app 'ready'. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }]);
}

const TYPES: Record<string, string> = { wav: 'audio/wav', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

/** `resolve` maps a URL (host "audio", "cover", "stems/<trackId>") to a file path, or null for 404. */
export function handleMedia(resolvePath: (url: URL) => string | null): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const path = resolvePath(new URL(request.url));
    if (!path) return new Response(null, { status: 404 });
    const contentType = TYPES[path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch {
      return new Response(null, { status: 404 });
    }
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = request.headers.get('range');
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m && (m[1] || m[2])) {
        if (m[1]) {
          start = Number(m[1]);
          end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        } else {
          start = Math.max(0, size - Number(m[2])); // suffix range: last N bytes
        }
        if (start > end || start >= size) {
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        }
        status = 206;
      }
    }
    const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>;
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    return new Response(body, { status, headers });
  });
}
