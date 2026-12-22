/** IPC: the catalogue (MusicBrainz recordings, setlist.fm shows). */
import { shell } from 'electron';
import { handle } from './handle.js';
import { getSettings, updateSettings } from '../appSettings.js';
import { edit, getSession } from '../appState.js';
import * as catalogue from '../catalogueFlow.js';

export function registerCatalogue(): void {
  handle('hasSetlistKey', async () => !!(await getSettings()).setlistFmApiKey);
  handle('setSetlistKey', async (key) => {
    await updateSettings({ setlistFmApiKey: key?.trim() || undefined });
  });
  handle('searchRecordings', (title, artist) => catalogue.searchRecordings(title, artist));
  handle('linkRecording', (markerId, link, useNames) => edit((s) => s.catalogue.linkRecording(markerId, link, { useNames })));
  handle('unlinkRecording', (markerId) => edit((s) => s.catalogue.unlinkRecording(markerId)));
  handle('searchSetlists', (q) => catalogue.searchSetlists(q));
  handle('matchSetlist', async (setlist) => {
    const s = getSession();
    return s ? catalogue.matchSetlist(s, setlist) : [];
  });
  handle('applySetlist', (ref, titles) => edit((s) => s.catalogue.applySetlist(ref, titles)));
  handle('unlinkSetlist', () => edit((s) => s.catalogue.unlinkSetlist()));
  handle('openCatalogue', (url) => {
    // Only the catalogues' own pages, opened in the browser when the user clicks.
    if (/^https:\/\/((www\.)?setlist\.fm|musicbrainz\.org)\//.test(url) && !process.env.SG_NO_SHELL) void shell.openExternal(url);
  });
}
