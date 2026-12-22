/** IPC: Tracklists, CUE sheets and Audacity labels, in and out (FR-10). */
import { handle } from './handle.js';
import { clipboard, dialog } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { decodeText, writeAudacityLabels, writeCue, writeTracklist, type MarkerFormat } from '../../core/markersIO.js';
import { edit, errorMessage, getSession, getWindow } from '../appState.js';

export function registerMarkerFiles(): void {
  handle('pickMarkerFile', async () => {
    const r = await dialog.showOpenDialog(getWindow()!, {
      title: 'Import markers',
      properties: ['openFile'],
      filters: [
        { name: 'CUE sheet, Audacity labels or tracklist', extensions: ['cue', 'txt', 'csv', 'md'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return { name: basename(r.filePaths[0]), text: decodeText(await readFile(r.filePaths[0])) };
  });
  handle('importMarkers', async (parsed, opts) => {
    let extra = {};
    const r = await edit(async (s) => {
      const res = await s.imports.apply(parsed, opts);
      extra = { imported: res.imported, outside: res.outside };
    });
    return { ...r, ...extra };
  });
  handle('exportMarkers', async (format: MarkerFormat) => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    const s = session;
    const p = s.project;
    const sr = p.source.sampleRate;
    const near = s.state.projectPath ?? s.state.suggestedPath ?? p.source.path;
    const stem = basename(near).replace(/\.(csproj\.json|sgtr)$/i, '');
    const spec = {
      cue: { ext: 'cue', name: 'CUE sheet', text: () => writeCue(p.markers, sr, p.album, basename(p.source.path)) },
      audacity: { ext: 'txt', name: 'Audacity labels', text: () => writeAudacityLabels(p.markers, sr) },
      tracklist: { ext: 'txt', name: 'Tracklist', text: () => writeTracklist(p.markers, sr) },
    }[format];
    const r = await dialog.showSaveDialog(getWindow()!, {
      title: `Export markers as ${spec.name}`,
      defaultPath: join(dirname(near), `${stem}${format === 'audacity' ? ' labels' : format === 'tracklist' ? ' tracklist' : ''}.${spec.ext}`),
      filters: [{ name: spec.name, extensions: [spec.ext] }],
    });
    if (r.canceled || !r.filePath) return { ok: true, path: null };
    try {
      // CUE players expect CRLF; a UTF-8 BOM helps them read non-ASCII titles.
      await writeFile(r.filePath, (format === 'cue' ? '\uFEFF' : '') + spec.text(), 'utf8');
      return { ok: true, path: r.filePath };
    } catch (e) {
      return { ok: false, error: errorMessage(e) };
    }
  });
  handle('copyText', (text: string) => clipboard.writeText(text));
}
