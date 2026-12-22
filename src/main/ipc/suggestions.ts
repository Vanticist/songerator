/** IPC: Split suggestions (FR-09). */
import { handle } from './handle.js';
import { IPC } from '../../shared/api.js';
import { edit, errorMessage, getSession, send } from '../appState.js';

export function registerSuggestions(): void {
  const progress = (f: number) => send(IPC.analysisProgress, f);
  handle('previewSuggestions', async (opts) => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    try {
      await session.analysis.get(progress);
      return { ok: true, suggestions: await session.suggestions.preview(opts) };
    } catch (e) {
      return { ok: false, error: errorMessage(e) };
    }
  });
  handle('suggestSplits', (opts) => edit((s) => s.suggestions.suggest(opts, progress)));
  handle('acceptSuggestion', async (sample: number, at?: number) => {
    let markerId: string | undefined;
    const r = await edit(async (s) => {
      markerId = (await s.suggestions.accept(sample, at)).marker.id;
    });
    return { ...r, markerId };
  });
  handle('rejectSuggestion', (sample: number) => edit((s) => s.suggestions.reject(sample)));
  handle('acceptAllSuggestions', () => edit((s) => s.suggestions.acceptAll()));
  handle('clearSuggestions', () => edit((s) => s.suggestions.clear()));
}
