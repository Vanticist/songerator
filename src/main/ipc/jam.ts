/** IPC: Jam mode (beats, bars and chords). */
import { handle } from './handle.js';
import { IPC } from '../../shared/api.js';
import { getSettings, updateSettings } from '../appSettings.js';
import { getSession, send } from '../appState.js';
import * as jam from '../jamFlow.js';

export function registerJam(): void {
  handle('getJam', async () => (await getSession()?.jam.get()) ?? null);
  handle('analyseJam', async (trackIds) => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    return jam.startJam(session, trackIds, (s) => send(IPC.jamStatus, s));
  });
  handle('cancelJam', () => jam.cancelJam());
  handle('setJamDownbeat', async (t: number | null, at: number) => (await getSession()?.jam.setDownbeat(t, at)) ?? null);
  handle('getJamDevice', async () => (await getSettings()).jamDevice ?? 'auto');
  handle('setJamDevice', async (device) => {
    await updateSettings({ jamDevice: device });
  });
}
