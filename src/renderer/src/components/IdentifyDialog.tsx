/**
 * Identify one song (milestone 15), like Jellyfin's Identify: type or correct the song and the
 * artist, press Enter, choose the right recording. MusicBrainz is asked only on Enter (or the
 * Search button), never while typing. Choosing a result sets the title, artist and catalogue
 * link in one undo step. What the lyrics suggest is only a hint, one click to use.
 */
import { BadgeCheck, Search, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import type { EditResult, Marker, RecordingCandidate } from '../../../shared/api';
import { ICON } from './ToolbarButton';

const api = window.api;

interface Props {
  marker: Marker;
  trackNumber: number | null;
  albumArtist: string;
  /** A title guessed from the lyrics (the line sung most often), if any. */
  lyricHint: string | null;
  run: (p: Promise<EditResult>) => Promise<EditResult>;
  onClose: () => void;
  onDone: (message: string) => void;
}

const duration = (s?: number) => (s === undefined ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

export function IdentifyDialog({ marker, trackNumber, albumArtist, lyricHint, run, onClose, onDone }: Props) {
  const [title, setTitle] = useState(marker.title);
  const [artist, setArtist] = useState(marker.artist ?? albumArtist);
  const [results, setResults] = useState<RecordingCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    const r = await api.searchRecordings(title.trim(), artist.trim());
    setBusy(false);
    if (r.ok) setResults(r.candidates);
    else setError(r.error);
  };

  const use = async (c: RecordingCandidate) => {
    const { score: _s, length: _l, disambiguation: _d, ...link } = c;
    const r = await run(api.linkRecording(marker.id, link, true));
    if (r.ok) onDone(`Identified as "${c.title}" by ${c.artist}. Ctrl+Z undoes it.`);
  };

  const unlink = async () => {
    const r = await run(api.unlinkRecording(marker.id));
    if (r.ok) onDone('Unlinked from MusicBrainz.');
  };

  const field = 'mt-1 w-full rounded-md bg-sunken px-2.5 py-1.5 text-sm text-gray-100 outline-none ring-1 ring-line focus:ring-accent-500';

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
      <div
        className="flex max-h-[80vh] w-[620px] max-w-[95vw] flex-col gap-3 rounded-xl border border-line bg-raised p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          e.stopPropagation();
        }}
        data-testid="identify-dialog"
      >
        <div className="flex items-start">
          <div className="flex-1">
            <div className="text-base text-gray-100">Identify {trackNumber ? `track ${trackNumber}` : 'this track'}</div>
            <div className="text-xs text-gray-500">Type the song and press Enter to search MusicBrainz. Nothing is sent while you type.</div>
          </div>
          <button aria-label="Close" className="rounded-md p-1 text-gray-400 hover:bg-white/10 hover:text-white" onClick={onClose}>
            <X {...ICON} />
          </button>
        </div>

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <label className="flex-[3] text-xs text-gray-400">
            Song
            <input autoFocus data-testid="identify-song" className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Song title" />
          </label>
          <label className="flex-[2] text-xs text-gray-400">
            Artist
            <input data-testid="identify-artist" className={field} value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Any artist" />
          </label>
          <button
            type="submit"
            data-testid="identify-search"
            disabled={!title.trim() || busy}
            className="inline-flex h-[34px] items-center gap-1.5 rounded-md bg-accent-500 px-3 text-sm text-white hover:bg-accent-400 disabled:opacity-40"
          >
            <Search {...ICON} size={15} />
            {busy ? 'Searching…' : 'Search'}
          </button>
        </form>

        {lyricHint && lyricHint !== title && (
          <div className="flex items-center gap-2 text-xs text-gray-400" data-testid="identify-hint">
            <Sparkles {...ICON} size={14} className="text-amber-300" />
            Sung most often:{' '}
            <button className="rounded-md bg-white/5 px-2 py-0.5 text-gray-200 hover:bg-white/10" onClick={() => setTitle(lyricHint)}>
              “{lyricHint}”
            </button>
          </div>
        )}

        {marker.link && (
          <div className="flex items-center gap-2 rounded-md bg-accent-500/10 px-3 py-2 text-xs text-gray-300">
            <BadgeCheck {...ICON} size={15} className="text-accent-300" />
            <span className="flex-1">
              Linked to “{marker.link.title}” by {marker.link.artist}
              {marker.link.release ? ` (${marker.link.release})` : ''}
            </span>
            <button className="text-gray-400 hover:text-white hover:underline" onClick={() => void unlink()}>
              Unlink
            </button>
          </div>
        )}

        {error && <div className="text-xs text-red-300">{error}</div>}

        {results && (
          <div className="min-h-0 overflow-auto rounded-md border border-line" data-testid="identify-list">
            {results.length === 0 ? (
              <div className="p-4 text-center text-sm text-gray-400">Nothing found. Check the spelling, or leave the artist empty.</div>
            ) : (
              results.map((c) => (
                <div key={c.id} className="flex items-center gap-3 border-b border-line px-3 py-2 text-sm last:border-b-0 hover:bg-white/5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-gray-100">
                      {c.title}
                      {c.disambiguation && <span className="text-gray-500"> ({c.disambiguation})</span>}
                    </div>
                    <div className="truncate text-xs text-gray-400">
                      {c.artist}
                      {c.release ? ` · ${c.release}` : ''}
                      {c.date ? ` · ${c.date.slice(0, 4)}` : ''}
                    </div>
                  </div>
                  {c.live && <span className="rounded bg-amber-400/15 px-1.5 text-[11px] text-amber-300">Live</span>}
                  <span className="w-10 text-right text-xs text-gray-500 tabular-nums">{duration(c.length)}</span>
                  <button className="rounded-md bg-white/5 px-2.5 py-1 text-xs text-gray-100 hover:bg-accent-500" onClick={() => void use(c)}>
                    Use
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
