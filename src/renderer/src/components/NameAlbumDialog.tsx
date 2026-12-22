/**
 * Make an album: the one place that asks what the recording is (milestone 13). A title or an
 * artist is enough; the rest can be filled in later. (Finding the show on setlist.fm here comes
 * with milestone 15.)
 */
import { useState } from 'react';
import type { AlbumInfo } from '../../../shared/api';

interface Props {
  /** What the album already has (e.g. from a link), to start from. */
  initial: Partial<AlbumInfo>;
  onMake: (fields: Partial<AlbumInfo>) => void;
  onCancel: () => void;
}

export function NameAlbumDialog({ initial, onMake, onCancel }: Props) {
  const [title, setTitle] = useState(initial.title ?? '');
  const [artist, setArtist] = useState(initial.albumArtist ?? '');
  const [year, setYear] = useState(initial.year ? String(initial.year) : '');
  const yearOk = year.trim() === '' || /^\d{4}$/.test(year.trim());
  const ok = (title.trim() !== '' || artist.trim() !== '') && yearOk;
  const submit = () => ok && onMake({ title: title.trim(), albumArtist: artist.trim(), ...(year.trim() ? { year: Number(year) } : {}) });
  const input = 'w-full rounded bg-black/30 px-2 py-1.5 text-sm outline-none ring-1 ring-white/10 focus:ring-accent-500';

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60" onMouseDown={onCancel}>
      <form
        className="w-[440px] max-w-[95vw] space-y-3 rounded-lg bg-raised p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onCancel();
        }}
        data-testid="name-album"
      >
        <div>
          <div className="text-base text-gray-100">Make an album</div>
          <div className="text-xs text-gray-500">What is this recording? A title or an artist is enough for now.</div>
        </div>
        <label className="block text-xs text-gray-400">
          Album title
          <input
            autoFocus
            className={input}
            value={title}
            placeholder="Live at the Lantern Room"
            onChange={(e) => setTitle(e.target.value)}
            data-testid="name-title"
          />
        </label>
        <label className="block text-xs text-gray-400">
          Artist
          <input className={input} value={artist} placeholder="Artist" onChange={(e) => setArtist(e.target.value)} data-testid="name-artist" />
        </label>
        <label className="block w-28 text-xs text-gray-400">
          Year
          <input className={input} value={year} inputMode="numeric" placeholder="2026" onChange={(e) => setYear(e.target.value)} />
        </label>
        {!yearOk && <div className="text-xs text-red-300">The year must be four digits.</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="rounded bg-white/5 px-3 py-1.5 text-sm hover:bg-white/10" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={!ok}
            className="rounded bg-accent-600 px-4 py-1.5 text-sm text-white hover:bg-accent-500 disabled:opacity-40"
            data-testid="name-make"
          >
            Make album
          </button>
        </div>
      </form>
    </div>
  );
}
