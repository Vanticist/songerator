/**
 * Electron main process entry: the window and startup. State and helpers live in appState.ts,
 * IPC handlers in ipc.ts, the menu in menu.ts. With --mcp it runs the MCP server instead.
 */
import { app, BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startAppLink, type AppLink } from '../mcp/link.js';
import { ProjectService } from '../mcp/service.js';
import { APP_NAME } from '../core/appName.js';
import { IPC } from '../shared/api.js';
import { closeSession, confirmUnsaved, getSession, getWindow, libraryRoot, loadRecent, projectsRoot, recentAlbums, send, setWindow } from './appState.js';
import { exportDir } from './exportFlow.js';
import { registerIpc } from './ipc/index.js';
import { runMcpMode } from './mcpMain.js';
import { handleMedia, registerMediaScheme } from './media.js';
import { buildMenu } from './menu.js';

// Tests isolate app settings with their own userData folder.
if (process.env.SG_USER_DATA) app.setPath('userData', process.env.SG_USER_DATA);

/** Started by an AI client as its MCP server: no window, see mcpMain.ts. */
const MCP_MODE = process.argv.includes('--mcp');

if (!MCP_MODE) registerMediaScheme();

let link: AppLink | null = null;
let quitting = false;

/** A recording or album passed on the command line (double-clicking a .sgtr starts the app with it). */
function fileArg(argv: string[]): string | null {
  for (const a of argv.slice(1)) {
    if (a.startsWith('-') || a === '.') continue;
    const p = resolve(a);
    if (/\.(sgtr|json|wav|mp3|m4a|flac|aac|ogg|opus|aiff?|wma|mp4|mkv|mov|webm)$/i.test(p) && existsSync(p)) return p;
  }
  return null;
}

/** Ask the window to open a file (it loads the waveform and player itself). */
function openInWindow(path: string): void {
  const w = getWindow();
  if (!w) return;
  if (w.isMinimized()) w.restore();
  w.focus();
  send(IPC.openFile, path);
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: '#0f1115',
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  setWindow(win);
  win.once('ready-to-show', () => win.show());
  win.webContents.once('did-finish-load', () => {
    const f = fileArg(process.argv);
    if (f) send(IPC.openFile, f);
  });
  // Unsaved work: ask before the window closes.
  win.on('close', (e) => {
    if (quitting || !getSession()?.dirty) return;
    e.preventDefault();
    void confirmUnsaved().then(async (ok) => {
      if (!ok) return;
      await closeSession({ force: true });
      win.close();
    });
  });
  win.on('closed', () => {
    if (getWindow() === win) setWindow(null);
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}

async function startLink(): Promise<void> {
  const service = new ProjectService({
    projectsRoot,
    libraryRoot,
    recent: recentAlbums,
    openSession: getSession,
    exportDir,
    onActivity: (message) => send(IPC.aiActivity, message),
  });
  try {
    link = await startAppLink(service, app.getPath('userData'));
  } catch (e) {
    console.error('AI link not started:', e);
  }
}

if (MCP_MODE) runMcpMode(projectsRoot, libraryRoot);
// One window: a second start (double-clicking an album) hands its file to the first. Not in
// development, which shares the installed app's data folder.
else if (!process.env.ELECTRON_RENDERER_URL && !app.requestSingleInstanceLock()) app.quit();
else startApp();

function startApp(): void {
  app.on('second-instance', (_e, argv) => {
    const f = fileArg(argv);
    if (f) openInWindow(f);
    else getWindow()?.focus();
  });
  void app.whenReady().then(async () => {
    await loadRecent();
    void startLink();
    handleMedia((url) => {
      const s = getSession();
      if (url.hostname === 'audio') return s?.wav.path ?? null;
      if (url.hostname === 'cover') return s?.project.album.coverArt ?? null;
      if (url.hostname === 'stems') return s?.stems.fileOf(decodeURIComponent(url.pathname.slice(1))) ?? null;
      return null;
    });
    registerIpc();
    buildMenu();
    createWindow();
  });

  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    void confirmUnsaved().then((ok) => {
      if (!ok) return;
      quitting = true;
      const l = link;
      link = null;
      void Promise.allSettled([closeSession({ force: true }), l?.close()]).finally(() => app.quit());
    });
  });

  app.on('window-all-closed', () => app.quit());
}
