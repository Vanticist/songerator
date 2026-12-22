/** IPC: Optional tools downloaded on first use, and opening a web link (milestone 7). */
import { handle } from './handle.js';
import { join } from 'node:path';
import { IPC } from '../../shared/api.js';
import { edit, projectsRoot, send } from '../appState.js';
import * as links from '../linkFlow.js';
import * as tools from '../toolsFlow.js';

export function registerLinks(): void {
  handle('toolStatus', () => tools.toolStatus());
  handle('installTool', (id) => tools.installTool(id, (p) => send(IPC.toolProgress, p)));
  handle('cancelDownload', () => tools.cancelDownload());
  handle('linkProbe', (url: string) => links.probe(url));
  handle('linkDownload', (url: string) => links.download(url, join(projectsRoot(), 'Downloads'), (f) => send(IPC.linkProgress, f)));
  handle('linkApply', async (info, thumbnail, opts) => {
    let applied: string[] = [];
    const r = await edit(async (s) => {
      applied = (await links.applyLink(s, info, thumbnail, opts)).applied;
    });
    return { ...r, applied };
  });
}
