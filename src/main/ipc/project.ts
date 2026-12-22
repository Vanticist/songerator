/** IPC: opening, closing, saving, the library and crash recovery, undo/redo, and the audio the UI shows. */
import { handle } from './handle.js';
import { dialog } from 'electron';
import { stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import {
  closeSession,
  discardRecovery,
  edit,
  getMediaRevision,
  getSession,
  getWindow,
  library,
  listRecovery,
  openPath,
  recentAlbums,
  recover,
  saveSession,
  updateTitle,
} from '../appState.js';
import { MEDIA_SCHEME } from '../media.js';
import type { EditResult } from '../../shared/api.js';

const AUDIO = ['wav', 'mp3', 'm4a', 'flac', 'aac', 'ogg', 'opus', 'aif', 'aiff', 'wma', 'mp4', 'mkv', 'mov', 'webm'];

/** Save, reporting a cancelled file dialog as such. */
async function save(saveAs: boolean): Promise<EditResult> {
  const r = await edit(async () => {
    if (!(await saveSession(saveAs))) throw Object.assign(new Error('Cancelled'), { cancelled: true });
  });
  return !r.ok && r.error === 'Cancelled' ? { ...r, cancelled: true } : r;
}

export function registerProject(): void {
  handle('pickFile', async (kind = 'any') => {
    const filters = {
      recording: [{ name: 'Recordings (audio or video)', extensions: AUDIO }],
      album: [{ name: 'Songerator albums', extensions: ['sgtr', 'json'] }],
      any: [{ name: 'Recordings and albums', extensions: [...AUDIO, 'sgtr', 'json'] }],
    }[kind];
    const r = await dialog.showOpenDialog(getWindow()!, {
      title: kind === 'album' ? 'Open album' : kind === 'recording' ? 'Open recording' : 'Open recording or album',
      properties: ['openFile'],
      filters: [...filters, { name: 'All files', extensions: ['*'] }],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  handle('open', (path: string, opts) => openPath(path, opts ?? {}));
  handle('close', () => closeSession());
  handle('makeAlbum', (fields) =>
    edit((s) => {
      s.makeAlbum(fields);
      updateTitle();
    }),
  );
  handle('getRecent', async () =>
    Promise.all(
      recentAlbums().map(async (path) => ({
        path,
        name: basename(path, extname(path)),
        exists: !!(await stat(path).catch(() => null)),
      })),
    ),
  );
  handle('getRecovery', () => listRecovery());
  handle('recover', (file: string) => recover(file));
  handle('discardRecovery', (file: string) => discardRecovery(file));
  handle('getLibraryUsage', () => library().usage());
  handle('clearLibrary', () => {
    const open = getSession()?.fingerprint;
    return library().clear(open ? [open] : []);
  });

  handle('getState', () => getSession()?.state ?? null);
  handle('getPeaks', () => {
    const s = getSession();
    return s ? { ...s.peaks } : null;
  });
  handle('getSamples', (start: number, count: number) => getSession()?.audio.read(start, count) ?? null);
  handle('getMediaUrl', () => (getSession() ? `${MEDIA_SCHEME}://audio/${getMediaRevision()}.wav` : null));
  handle('setSettings', (fields) => edit((s) => s.setSettings(fields)));
  handle('undo', () => edit((s) => s.undo()));
  handle('redo', () => edit((s) => s.redo()));
  handle('save', () => save(false));
  handle('saveAs', () => save(true));
}
