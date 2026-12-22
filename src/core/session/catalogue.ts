/** Linking tracks and the show to music catalogues (MusicBrainz, setlist.fm); each change is one undo step. */
import type { RecordingLink, SetlistRef } from '../catalogue/types.js';
import { updateMarker } from '../model.js';
import type { EditContext } from './context.js';
import type { SessionState } from './state.js';

export class CatalogueEdits {
  constructor(private readonly ctx: EditContext) {}

  /** Link a track to a recording; with `useNames`, also take its title and artist. */
  linkRecording(markerId: string, link: RecordingLink, opts: { useNames?: boolean } = {}): SessionState {
    const fields = opts.useNames ? { link, title: link.title, artist: link.artist } : { link };
    return this.ctx.commit(updateMarker(this.ctx.project, markerId, fields), `${opts.useNames ? 'Identify' : 'Link'} "${link.title}"`);
  }

  unlinkRecording(markerId: string): SessionState {
    return this.ctx.commit(updateMarker(this.ctx.project, markerId, { link: null }), 'Unlink recording');
  }

  /**
   * Link the recording to a setlist.fm show and title the matched tracks, in one step. Empty
   * album details are filled from the show (artist, year, "Live at <venue>, <city>").
   */
  applySetlist(ref: SetlistRef, titles: { id: string; title: string }[]): SessionState {
    let p = this.ctx.project;
    for (const t of titles) p = updateMarker(p, t.id, { title: t.title });
    const a = p.album;
    p = {
      ...p,
      album: {
        ...a,
        setlist: ref,
        albumArtist: a.albumArtist || ref.artist,
        year: a.year ?? Number(ref.date.slice(0, 4)),
        title: a.title || `Live at ${ref.venue}, ${ref.city} (${ref.date})`,
      },
    };
    return this.ctx.commit(p, `Setlist from setlist.fm (${titles.length} titles)`);
  }

  unlinkSetlist(): SessionState {
    return this.ctx.commit({ ...this.ctx.project, album: { ...this.ctx.project.album, setlist: null } }, 'Unlink setlist');
  }
}
