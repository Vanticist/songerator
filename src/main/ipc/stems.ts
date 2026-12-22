/** IPC: stems (separating instruments, deleting and exporting them). */
import { handle } from './handle.js';
import { IPC } from '../../shared/api.js';
import { getSession, send } from '../appState.js';
import * as stems from '../stemsFlow.js';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function registerStems(): void {
  handle('getStems', async () => (await getSession()?.stems.list()) ?? []);
  handle('separateStems', async (trackIds) => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    return stems.startStems(session, trackIds, (s) => send(IPC.stemsStatus, s));
  });
  handle('cancelStems', () => stems.cancelStems());
  handle('deleteStems', async (trackIds) => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    try {
      await stems.deleteStems(session, trackIds);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });
  handle('exportStems', async (trackIds, mix) => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    try {
      return { ok: true, ...(await stems.exportStems(session, trackIds, mix)) };
    } catch (e) {
      return { ok: false, error: message(e) };
    }
  });
}
