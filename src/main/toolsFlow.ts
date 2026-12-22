/**
 * Optional helper programs (yt-dlp, whisper.cpp and its models), downloaded on first use with
 * the user's consent. One download runs at a time and can be cancelled.
 */
import { app } from 'electron';
import { join } from 'node:path';
import { TOOLS, ToolStore, type DownloadProgress, type ToolId } from '../core/tools.js';

let store: ToolStore | null = null;
/** Tools live in the app's data folder; tests share one cached folder via SG_TOOLS_DIR. */
export function tools(): ToolStore {
  return (store ??= new ToolStore(process.env.SG_TOOLS_DIR || join(app.getPath('userData'), 'tools')));
}

let current: AbortController | null = null;

/** Cancel a running tool or link download. */
export function cancelDownload(): void {
  current?.abort();
}

/** Start a new cancellable download, cancelling any running one. */
export function downloadController(): AbortController {
  current?.abort();
  current = new AbortController();
  return current;
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function toolStatus() {
  return { installed: await tools().status(), info: TOOLS };
}

export async function installTool(id: ToolId, onProgress: (p: DownloadProgress) => void): Promise<{ ok: true } | { ok: false; error: string }> {
  const c = downloadController();
  try {
    await tools().install(id, { onProgress, signal: c.signal });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: c.signal.aborted ? 'Cancelled' : message(e) };
  }
}
