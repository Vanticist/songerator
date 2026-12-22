/**
 * The main process's state: the window and the open Session, plus the helpers every IPC
 * handler uses. All editing goes through Session (one undo history; the MCP server shares it).
 *
 * Milestone 13: a recording opens to listen to; an album is saved only when the user saves it,
 * and closing or opening something else with unsaved work asks Save / Don't save / Cancel.
 */
import { APP_NAME, appFolder } from '../core/appName.js';
import { app, dialog, type BrowserWindow } from 'electron';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { readAlbumFile } from '../core/albumFile.js';
import { Library } from '../core/library.js';
import { samePath } from '../core/paths.js';
import { ProjectInvariantError, type AlbumInfo } from '../core/project.js';
import { Session } from '../core/session.js';
import { IPC, type EditResult, type RecoveryItem } from '../shared/api.js';
import * as jam from './jamFlow.js';
import * as stemsFlow from './stemsFlow.js';
import * as lyrics from './transcribeFlow.js';

let win: BrowserWindow | null = null;
let session: Session | null = null;
/** Bumped per opened project so the audio URL changes and the player reloads. */
let mediaRevision = 0;

export const getWindow = () => win;
export const setWindow = (w: BrowserWindow | null) => {
  win = w;
};
export const getSession = () => session;
export const getMediaRevision = () => mediaRevision;

export const projectsRoot = () => process.env.SG_PROJECTS_DIR || appFolder(app.getPath('documents'));
/** Everything worked out from recordings (library.ts). */
export const libraryRoot = () => process.env.SG_LIBRARY_DIR || join(app.getPath('userData'), 'library');
/** Crash-recovery copies of unsaved albums. */
export const recoveryDir = () => join(app.getPath('userData'), 'recovery');

let library_: Library | null = null;
export const library = () => (library_ ??= new Library(libraryRoot()));

export function send(channel: string, value: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, value);
}

export function errorMessage(e: unknown): string {
  if (e instanceof ProjectInvariantError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

/** Run an edit against the open session and turn exceptions into a message for the UI. */
export async function edit(fn: (s: Session) => unknown): Promise<EditResult> {
  if (!session) return { ok: false, error: 'No project is open' };
  try {
    await fn(session);
    return { ok: true, state: session.state };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

// ---- recent albums -------------------------------------------------------------------------

const recentFile = () => join(app.getPath('userData'), 'recent.json');
let recent_: string[] = [];

export async function loadRecent(): Promise<void> {
  try {
    recent_ = (JSON.parse(await readFile(recentFile(), 'utf8')) as string[]).filter((p) => typeof p === 'string');
  } catch {
    recent_ = [];
  }
}

/** Album files opened or saved lately, newest first (also offered to the AI). */
export const recentAlbums = () => recent_;

async function addRecent(path: string): Promise<void> {
  recent_ = [path, ...recent_.filter((p) => !samePath(p, path))].slice(0, 12);
  // Windows' own recent list (jump list), but not from test runs with their own user data.
  if (!process.env.SG_USER_DATA) app.addRecentDocument(path);
  await mkdir(dirname(recentFile()), { recursive: true });
  await writeFile(recentFile(), JSON.stringify(recent_, null, 1), 'utf8').catch(() => undefined);
}

// ---- closing and saving --------------------------------------------------------------------

async function closeNow(): Promise<void> {
  const s = session;
  lyrics.stopFor(s);
  jam.stopFor(s);
  stemsFlow.stopFor(s);
  session = null;
  if (s) await s.close();
  send(IPC.state, null);
  updateTitle();
}

/**
 * Save the album: to its file, or (Save As, or never saved) to a file the user picks.
 * Resolves to false when the user cancelled the file dialog. SG_TEST_SAVE_DIR skips the dialog.
 */
export async function saveSession(saveAs = false): Promise<boolean> {
  const s = session;
  if (!s) throw new Error('No project is open');
  if (!s.isAlbum) throw new Error('A recording you are listening to has nothing to save: choose Make an album first');
  if (!saveAs && s.state.projectPath) {
    await s.save();
  } else {
    const suggested = s.state.suggestedPath ?? join(projectsRoot(), 'Album.sgtr');
    let target: string | null;
    if (process.env.SG_TEST_SAVE_DIR) target = join(process.env.SG_TEST_SAVE_DIR, basename(suggested));
    else {
      const r = await dialog.showSaveDialog(win!, {
        title: saveAs ? 'Save album as' : 'Save album',
        defaultPath: suggested,
        filters: [{ name: 'Songerator album', extensions: ['sgtr'] }],
      });
      target = r.canceled || !r.filePath ? null : r.filePath;
    }
    if (!target) return false;
    await s.saveAs(target);
  }
  await addRecent(s.state.projectPath!);
  updateTitle();
  return true;
}

/**
 * With unsaved work, ask Save / Don't save / Cancel. Resolves to true when it is fine to go
 * on (saved, or the user chose not to). SG_TEST_UNSAVED answers for tests: save|discard|cancel.
 */
export async function confirmUnsaved(): Promise<boolean> {
  const s = session;
  if (!s?.dirty) return true;
  let answer = process.env.SG_TEST_UNSAVED as 'save' | 'discard' | 'cancel' | undefined;
  if (!answer) {
    const name = albumName(s);
    const r = await dialog.showMessageBox(win!, {
      type: 'warning',
      title: APP_NAME,
      message: `Save changes to "${name}"?`,
      detail: s.state.projectPath ? undefined : 'This album has not been saved yet.',
      buttons: ['Save', "Don't save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    answer = (['save', 'discard', 'cancel'] as const)[r.response];
  }
  if (answer === 'cancel') return false;
  if (answer === 'save') {
    try {
      return await saveSession();
    } catch (e) {
      dialog.showErrorBox('Could not save', errorMessage(e));
      return false;
    }
  }
  return true;
}

/** Close the open recording or album, asking first about unsaved work. False if the user cancelled. */
export async function closeSession(opts: { force?: boolean } = {}): Promise<boolean> {
  if (!opts.force && !(await confirmUnsaved())) return false;
  await closeNow();
  return true;
}

function albumName(s: Session): string {
  const { album } = s.project;
  if (album.title) return album.title;
  if (s.state.projectPath) return basename(s.state.projectPath, extname(s.state.projectPath));
  return s.isAlbum ? 'Untitled album' : basename(s.project.source.path, extname(s.project.source.path));
}

export function updateTitle(): void {
  if (!win || win.isDestroyed()) return;
  if (!session) return win.setTitle(APP_NAME);
  const { album } = session.project;
  const name = album.title && album.albumArtist ? `${album.title} — ${album.albumArtist}` : albumName(session);
  win.setTitle(`${session.dirty ? '* ' : ''}${name} · ${APP_NAME}`);
}

// ---- opening -------------------------------------------------------------------------------

/**
 * Open a recording (to listen to) or an album file, after asking about unsaved work.
 * With `asAlbum`, a recording becomes an album at once, named with those details.
 */
export async function openPath(path: string, opts: { asAlbum?: Partial<AlbumInfo> } = {}): Promise<EditResult> {
  if (!(await confirmUnsaved())) return { ok: false, error: 'Cancelled', cancelled: true };
  await closeNow();
  try {
    const s = await Session.open(path, { library: library(), recoveryDir: recoveryDir(), onProgress: (p) => send(IPC.progress, p) });
    if (opts.asAlbum) s.makeAlbum(opts.asAlbum);
    attach(s);
    if (s.state.projectPath) await addRecent(s.state.projectPath);
    return { ok: true, state: s.state };
  } catch (e) {
    send(IPC.progress, { phase: 'done' });
    return { ok: false, error: errorMessage(e) };
  }
}

function attach(s: Session): void {
  session = s;
  mediaRevision++;
  s.on('change', (state) => {
    send(IPC.state, state);
    updateTitle();
  });
  updateTitle();
  send(IPC.state, s.state);
}

// ---- crash recovery ------------------------------------------------------------------------

/** Unsaved albums left behind by a crash. */
export async function listRecovery(): Promise<RecoveryItem[]> {
  const out: RecoveryItem[] = [];
  for (const f of await readdir(recoveryDir()).catch(() => [])) {
    if (!f.endsWith('.sgtr')) continue;
    const file = join(recoveryDir(), f);
    try {
      const a = await readAlbumFile(file);
      out.push({
        file,
        name: a.album.title || (a.recovery?.path ? basename(a.recovery.path, '.sgtr') : basename(a.recording.path, extname(a.recording.path))),
        savedPath: a.recovery?.path ?? null,
        at: a.recovery?.at ?? 0,
      });
    } catch {
      /* not readable: ignore */
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Reopen a recovered album (unsaved, as it was); its recovery copy is then removed. */
export async function recover(file: string): Promise<EditResult> {
  const r = await openPath(file);
  if (r.ok) await rm(file, { force: true });
  return r;
}

export async function discardRecovery(file: string): Promise<void> {
  if (dirname(file) === recoveryDir()) await rm(file, { force: true });
}
