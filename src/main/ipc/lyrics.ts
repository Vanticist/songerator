/** IPC: Transcripts, titles from lyrics, and song identification (milestone 7). */
import { handle } from './handle.js';
import { shell } from 'electron';
import { IPC } from '../../shared/api.js';
import { edit, getSession, send } from '../appState.js';
import * as identify from '../identifyFlow.js';
import * as lyrics from '../transcribeFlow.js';

export function registerLyrics(): void {
  handle('getTranscript', async () => (await getSession()?.lyrics.get()) ?? null);
  handle('transcribe', async (opts) => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    return lyrics.startTranscribe(
      session,
      opts,
      (s) => send(IPC.transcribeStatus, s),
      () => undefined,
    );
  });
  handle('cancelTranscribe', () => lyrics.cancelTranscribe());
  handle('titlesFromLyrics', async () => {
    let filled = 0;
    const r = await edit(async (s) => {
      filled = (await s.lyrics.titlesFromChorus()).filled.length;
    });
    return { ...r, filled };
  });
  handle('identifySongs', async () => {
    const session = getSession();
    if (!session) return { ok: false, error: 'No project is open' };
    return identify.identify(session, (done, total) => send(IPC.identifyProgress, { done, total }));
  });
  handle('cancelIdentify', () => identify.cancelIdentify());
  handle('applySongTitles', (titles: { id: string; title: string }[], albumArtist?: string) =>
    edit((s) => {
      s.album.updateMetadata(albumArtist ? { albumArtist } : undefined, titles, `Song titles from lyrics (${titles.length})`);
    }),
  );
  handle('lookUpLyrics', (line: string) => {
    // Only when the user clicks "Look up": the line goes to the search engine (NFR-08).
    void shell.openExternal(`https://www.google.com/search?q=${encodeURIComponent(`"${line}" lyrics`)}`);
  });
}
