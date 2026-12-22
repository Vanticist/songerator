/** Album details, cover art, and album + track metadata together (FR-08). */
import { importCover } from '../cover.js';
import { updateMarker, type AlbumInfo } from '../model.js';
import type { EditContext } from './context.js';
import type { TrackFields } from './markers.js';
import type { SessionState } from './state.js';

export type AlbumFields = Partial<Pick<AlbumInfo, 'title' | 'albumArtist' | 'year' | 'genre'>>;

export class AlbumEdits {
  constructor(private readonly ctx: EditContext) {}

  update(fields: Partial<AlbumInfo>): SessionState {
    const a = this.ctx.project.album;
    if ((Object.keys(fields) as (keyof AlbumInfo)[]).every((k) => a[k] === fields[k])) return this.ctx.state;
    return this.ctx.commit({ ...this.ctx.project, album: { ...a, ...fields } }, 'coverArt' in fields ? 'Change cover art' : 'Edit album');
  }

  /** Copy an image into the library and use it as the cover (undoable; the album file embeds it). */
  async setCover(imagePath: string): Promise<SessionState> {
    return this.update({ coverArt: await importCover(imagePath, this.ctx.dataDir) });
  }

  /**
   * Album and per-track fields in one undo step (for imports, AI edits, lyrics). Tracks are
   * addressed by marker id. Cover art is not settable here.
   */
  updateMetadata(album: AlbumFields | undefined, tracks: ({ id: string } & TrackFields)[], label = 'Edit metadata'): SessionState {
    const before = this.ctx.project;
    let next = before;
    if (album) {
      if (album.year !== undefined && album.year !== null && !(Number.isInteger(album.year) && album.year >= 1000 && album.year <= 9999)) {
        throw new Error(`Year must be four digits, got ${album.year}`);
      }
      next = { ...next, album: { ...next.album, ...defined(album) } };
    }
    for (const { id, ...fields } of tracks) {
      if (!next.markers.some((m) => m.id === id)) throw new Error(`No track with marker id ${id}`);
      next = updateMarker(next, id, defined(fields));
    }
    const same = JSON.stringify(next.album) === JSON.stringify(before.album) && JSON.stringify(next.markers) === JSON.stringify(before.markers);
    return same ? this.ctx.state : this.ctx.commit(next, label);
  }
}

const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
