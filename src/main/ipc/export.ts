/** IPC: The export window and running an export (FR-12, FR-13, FR-14). */
import { handle } from './handle.js';
import { dialog, shell } from 'electron';
import { IPC } from '../../shared/api.js';
import { getSession, getWindow, send } from '../appState.js';
import { updateSettings } from '../appSettings.js';
import { getExportInfo, runExport } from '../exportFlow.js';

export function registerExport(): void {
  handle('getExportInfo', async () => {
    const s = getSession();
    return s ? getExportInfo(s) : null;
  });
  handle(
    'setExportOptions',
    async (o: { exportDir?: string; addToAppleMusic?: boolean; watchFolder?: string; oneFile?: boolean; oneFileFormat?: 'm4a' | 'm4b' }) => {
      await updateSettings({
        ...(o.oneFileFormat !== undefined ? { oneFileFormat: o.oneFileFormat } : {}),
        ...(o.oneFile !== undefined ? { exportOneFile: o.oneFile } : {}),
        ...(o.exportDir !== undefined ? { exportDir: o.exportDir } : {}),
        ...(o.addToAppleMusic !== undefined ? { addToAppleMusic: o.addToAppleMusic } : {}),
        ...(o.watchFolder !== undefined ? { appleMusicWatchFolder: o.watchFolder } : {}),
      });
    },
  );
  handle('chooseExportDir', async () => {
    const r = await dialog.showOpenDialog(getWindow()!, { title: 'Export albums to', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    await updateSettings({ exportDir: r.filePaths[0] });
    return r.filePaths[0];
  });
  handle('chooseWatchFolder', async () => {
    const r = await dialog.showOpenDialog(getWindow()!, {
      title: 'Choose Apple Music\'s "Automatically Add to Music" folder (Apple Music → Settings → Files shows the Media folder)',
      properties: ['openDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    await updateSettings({ appleMusicWatchFolder: r.filePaths[0] });
    return r.filePaths[0];
  });
  handle('exportAlbum', async () => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No album is open' };
    // Export reads the album as it is in the app: it need not be saved first.
    const outcome = await runExport(session, (e) => send(IPC.exportProgress, e));
    // Fallback (spec §8): without a watch folder, show the files so they can be dragged into Apple Music.
    if (outcome.ok && outcome.appleMusic?.status === 'no-folder' && !process.env.SG_NO_SHELL) void shell.openPath(outcome.albumDir);
    return outcome;
  });
  handle('openFolder', (path: string) => {
    if (!process.env.SG_NO_SHELL) void shell.openPath(path);
  });
}
