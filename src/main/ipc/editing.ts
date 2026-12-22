/** IPC: Markers, album details and cover art (FR-03 … FR-08). */
import { handle } from './handle.js';
import { dialog } from 'electron';
import { type MarkerFields } from '../../shared/api.js';
import { edit, getSession, getWindow } from '../appState.js';
import { MEDIA_SCHEME } from '../media.js';

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'avif'];

export function registerEditing(): void {
  handle('addMarker', async (sample: number) => {
    let markerId: string | undefined;
    const r = await edit(async (s) => {
      markerId = (await s.markers.add(sample)).marker.id;
    });
    return { ...r, markerId };
  });
  handle('moveMarker', (id: string, sample: number) => edit((s) => s.markers.move(id, sample)));
  handle('nudgeMarker', (id: string, delta: number) => edit((s) => s.markers.nudge(id, delta)));
  handle('removeMarker', (id: string) => edit((s) => s.markers.remove(id)));
  handle('updateMarker', (id: string, fields: MarkerFields) => edit((s) => s.markers.update(id, fields)));
  handle('updateAlbum', (fields) => edit((s) => s.album.update(fields)));
  handle('setCover', (path: string) => edit((s) => s.album.setCover(path)));
  handle('pickCover', async () => {
    const session = getSession();
    if (!session) return null;
    const r = await dialog.showOpenDialog(getWindow()!, {
      title: 'Choose cover art',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const path = r.filePaths[0];
    return edit((s) => s.album.setCover(path));
  });
  handle('getCoverUrl', () => {
    const cover = getSession()?.project.album.coverArt;
    return cover ? `${MEDIA_SCHEME}://cover/${encodeURIComponent(cover.split(/[\\/]/).pop()!)}` : null;
  });
}
