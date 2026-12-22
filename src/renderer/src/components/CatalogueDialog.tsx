/**
 * Catalogue (Ctrl+K): match the recording to the show's setlist on setlist.fm, and link
 * tracks to recordings on MusicBrainz (like Jellyfin's "Identify"). Nothing is sent until the
 * user presses Search, and nothing changes until they apply (one undo step each).
 */
import { useEffect, useState } from 'react';
import type { Project, RecordingCandidate, Setlist, SetlistMatch } from '../../../shared/api';

const api = window.api;

interface Props {
  project: Project;
  selectedId: string | null;
  onClose: () => void;
  onError: (m: string) => void;
  onDone: (m: string) => void;
}

const field = 'rounded bg-black/30 px-2 py-1 text-sm text-gray-100 outline-none focus:ring-1 focus:ring-accent-500';
const button = 'rounded bg-white/5 px-3 py-1 text-sm hover:bg-white/10 disabled:opacity-40';
const primary = 'rounded bg-accent-600 px-3 py-1 text-sm font-medium text-white hover:bg-accent-500 disabled:opacity-40';

export function CatalogueDialog({ project, selectedId, onClose, onError, onDone }: Props) {
  const [tab, setTab] = useState<'setlist' | 'recording'>('setlist');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const tabBtn = (id: typeof tab, label: string) => (
    <button className={`rounded px-3 py-1 text-sm ${tab === id ? 'bg-white/15 text-white' : 'text-gray-400 hover:bg-white/5'}`} onClick={() => setTab(id)}>
      {label}
    </button>
  );
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
      <div
        className="flex max-h-[85vh] w-[760px] max-w-[95vw] flex-col rounded-lg bg-raised p-5 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        data-testid="catalogue-dialog"
      >
        <div className="mb-3 flex items-center gap-2">
          <div className="mr-3 text-base text-gray-100">Catalogue</div>
          {tabBtn('setlist', 'Setlist (setlist.fm)')}
          {tabBtn('recording', 'Recordings (MusicBrainz)')}
          <button className={`ml-auto ${button}`} onClick={onClose}>
            Close
          </button>
        </div>
        {tab === 'setlist' ? (
          <SetlistTab project={project} onError={onError} onDone={onDone} />
        ) : (
          <RecordingTab project={project} selectedId={selectedId} onError={onError} onDone={onDone} />
        )}
      </div>
    </div>
  );
}

// ---- setlist.fm ------------------------------------------------------------------------

function SetlistTab({ project, onError, onDone }: { project: Project; onError: (m: string) => void; onDone: (m: string) => void }) {
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [artist, setArtist] = useState(project.album.setlist?.artist ?? project.album.albumArtist);
  const [date, setDate] = useState(project.album.setlist?.date ?? '');
  const [year, setYear] = useState(project.album.year ? String(project.album.year) : '');
  const [city, setCity] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Setlist[] | null>(null);
  const [chosen, setChosen] = useState<Setlist | null>(null);
  const [matches, setMatches] = useState<SetlistMatch[] | null>(null);
  const [use, setUse] = useState<Set<string>>(new Set());

  useEffect(() => void api.hasSetlistKey().then(setHasKey), []);

  const search = async () => {
    setBusy(true);
    setChosen(null);
    setMatches(null);
    const r = await api.searchSetlists({ artist, ...(date ? { date } : year ? { year: Number(year) } : {}), ...(city ? { city } : {}) });
    setBusy(false);
    if (!r.ok) {
      if (r.needsKey) setHasKey(false);
      return onError(r.error);
    }
    setResults(r.setlists);
  };

  const choose = async (s: Setlist) => {
    setChosen(s);
    const m = await api.matchSetlist(s);
    setMatches(m);
    const titles = new Map(project.markers.map((x) => [x.id, x.title]));
    setUse(new Set(m.filter((x) => x.title && x.title !== titles.get(x.trackId)).map((x) => x.trackId)));
  };

  const apply = async () => {
    if (!chosen || !matches) return;
    const titles = matches.filter((m) => m.title && use.has(m.trackId)).map((m) => ({ id: m.trackId, title: m.title! }));
    const r = await api.applySetlist(chosen.ref, titles);
    if (!r.ok) return onError(r.error);
    onDone(`Linked to the ${chosen.ref.date} show at ${chosen.ref.venue}; ${titles.length} title${titles.length === 1 ? '' : 's'} set. Ctrl+Z undoes it.`);
  };

  if (hasKey === null) return null;
  if (!hasKey)
    return (
      <div data-testid="setlist-key" className="space-y-3 text-sm text-gray-300">
        <p>
          setlist.fm needs an API key, free for non-commercial use. With a setlist.fm account, apply on its{' '}
          <button className="text-accent-300 hover:underline" onClick={() => void api.openCatalogue('https://www.setlist.fm/settings/api')}>
            API settings page
          </button>
          , then paste the key here. It is kept on this computer only and sent only to setlist.fm.
        </p>
        <div className="flex gap-2">
          <input className={`${field} flex-1`} placeholder="setlist.fm API key" value={key} onChange={(e) => setKey(e.target.value)} />
          <button className={primary} disabled={!key.trim()} onClick={() => void api.setSetlistKey(key).then(() => setHasKey(true))}>
            Save key
          </button>
        </div>
      </div>
    );

  const linked = project.album.setlist;
  return (
    <div className="flex min-h-0 flex-col gap-3 text-sm">
      {linked && (
        <div className="flex items-center gap-2 rounded bg-white/5 px-3 py-2 text-gray-300">
          Linked: {linked.artist}, {linked.date}, {linked.venue}, {linked.city}
          <button className="text-accent-300 hover:underline" onClick={() => void api.openCatalogue(linked.url)}>
            open
          </button>
          <button className="ml-auto text-gray-400 hover:underline" onClick={() => void api.unlinkSetlist()}>
            Unlink
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5 text-xs text-gray-400">
          Artist
          <input data-testid="setlist-artist" className={`${field} w-56`} value={artist} onChange={(e) => setArtist(e.target.value)} />
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-gray-400">
          Date of the show
          <input data-testid="setlist-date" type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-gray-400">
          or year
          <input className={`${field} w-20`} value={year} disabled={!!date} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} />
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-gray-400">
          City
          <input className={`${field} w-32`} value={city} onChange={(e) => setCity(e.target.value)} />
        </label>
        <button data-testid="setlist-search" className={primary} disabled={busy || !artist.trim()} onClick={() => void search()}>
          {busy ? 'Searching…' : 'Search'}
        </button>
        <button className="ml-auto text-xs text-gray-500 hover:underline" onClick={() => void api.setSetlistKey(null).then(() => setHasKey(false))}>
          Change API key
        </button>
      </div>

      {results && !chosen && (
        <div className="min-h-0 overflow-y-auto rounded border border-line">
          {results.length === 0 && <div className="p-3 text-gray-400">No shows found. Try only the year, or a different spelling.</div>}
          {results.map((s) => (
            <button
              key={s.ref.id}
              data-testid="setlist-result"
              className="flex w-full gap-3 border-b border-white/5 px-3 py-1.5 text-left hover:bg-white/5"
              onClick={() => void choose(s)}
            >
              <span className="tabular-nums text-gray-300">{s.ref.date}</span>
              <span className="flex-1 truncate text-gray-100">
                {s.ref.venue}, {s.ref.city}, {s.ref.country}
              </span>
              {s.ref.tour && <span className="truncate text-gray-500">{s.ref.tour}</span>}
              <span className="text-gray-400">{s.songs.length} songs</span>
            </button>
          ))}
        </div>
      )}

      {chosen && matches && (
        <>
          <div className="text-gray-300">
            {chosen.ref.artist}, {chosen.ref.date}, {chosen.ref.venue}. Proposed titles, in setlist order:
          </div>
          <div className="min-h-0 overflow-y-auto rounded border border-line" data-testid="setlist-matches">
            {project.markers.map((m, i) => {
              const x = matches.find((y) => y.trackId === m.id);
              const song = x?.song !== null && x?.song !== undefined ? chosen.songs[x.song] : undefined;
              return (
                <label key={m.id} className="flex items-center gap-2 border-b border-white/5 px-2 py-1">
                  <input
                    type="checkbox"
                    disabled={!x?.title}
                    checked={use.has(m.id)}
                    onChange={() => setUse((u) => new Set(u.has(m.id) ? [...u].filter((k) => k !== m.id) : [...u, m.id]))}
                  />
                  <span className="w-6 text-right tabular-nums text-gray-500">{i + 1}</span>
                  <span className="w-48 truncate text-gray-400">{m.title || (m.excluded ? '(excluded)' : 'Untitled')}</span>
                  <span className="text-gray-600">→</span>
                  <span className="min-w-0 flex-1 truncate text-gray-100">
                    {x?.title ?? '—'}
                    {song?.cover && <span className="text-gray-500"> ({song.cover} cover)</span>}
                    {song?.tape && <span className="text-gray-500"> (tape)</span>}
                  </span>
                  {x?.basis && (
                    <span
                      className={`rounded px-1.5 text-xs ${x.basis === 'order' ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'}`}
                      title={
                        x.basis === 'order'
                          ? 'No evidence of its own: it sits between matched songs in the setlist. Check it.'
                          : x.basis === 'title'
                            ? 'The track title matches'
                            : 'The song name is sung in this track'
                      }
                    >
                      {x.basis === 'order' ? 'by order' : x.basis === 'title' ? 'title' : 'lyrics'}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
          <div className="flex justify-end gap-2">
            <button className={button} onClick={() => setChosen(null)}>
              Back to the shows
            </button>
            <button data-testid="setlist-apply" className={primary} onClick={() => void apply()}>
              Link the show and apply {use.size} title{use.size === 1 ? '' : 's'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---- MusicBrainz ------------------------------------------------------------------------

function RecordingTab({
  project,
  selectedId,
  onError,
  onDone,
}: {
  project: Project;
  selectedId: string | null;
  onError: (m: string) => void;
  onDone: (m: string) => void;
}) {
  const [trackId, setTrackId] = useState(selectedId ?? project.markers[0]!.id);
  const marker = project.markers.find((m) => m.id === trackId) ?? project.markers[0]!;
  const [title, setTitle] = useState(marker.title);
  const [artist, setArtist] = useState(marker.artist ?? project.album.albumArtist);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<RecordingCandidate[] | null>(null);
  const [useNames, setUseNames] = useState(true);

  const pick = (id: string) => {
    const m = project.markers.find((x) => x.id === id)!;
    setTrackId(id);
    setTitle(m.title);
    setArtist(m.artist ?? project.album.albumArtist);
    setFound(null);
  };

  const search = async () => {
    setBusy(true);
    const r = await api.searchRecordings(title, artist);
    setBusy(false);
    if (!r.ok) return onError(r.error);
    setFound(r.candidates);
  };

  const link = async (c: RecordingCandidate) => {
    const { score: _s, length: _l, disambiguation: _d, ...rest } = c;
    const r = await api.linkRecording(marker.id, rest, useNames);
    if (!r.ok) return onError(r.error);
    onDone(`Track ${project.markers.indexOf(marker) + 1} linked to "${c.title}" by ${c.artist}.`);
  };

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return (
    <div className="flex min-h-0 flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5 text-xs text-gray-400">
          Track
          <select className={`${field} w-44`} value={marker.id} onChange={(e) => pick(e.target.value)}>
            {project.markers.map((m, i) => (
              <option key={m.id} value={m.id} className="bg-raised">
                {i + 1}. {m.title || 'Untitled'}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-gray-400">
          Title
          <input data-testid="recording-title" className={`${field} w-52`} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="flex flex-col gap-0.5 text-xs text-gray-400">
          Artist
          <input className={`${field} w-48`} value={artist} onChange={(e) => setArtist(e.target.value)} />
        </label>
        <button data-testid="recording-search" className={primary} disabled={busy || !title.trim()} onClick={() => void search()}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </div>
      {marker.link && (
        <div className="flex items-center gap-2 rounded bg-white/5 px-3 py-2 text-gray-300">
          Linked: {marker.link.title} by {marker.link.artist}
          {marker.link.live ? ' (live)' : ''}
          {marker.link.release ? `, on ${marker.link.release}` : ''}
          <button className="text-accent-300 hover:underline" onClick={() => void api.openCatalogue(`https://musicbrainz.org/recording/${marker.link!.id}`)}>
            open
          </button>
          <button className="ml-auto text-gray-400 hover:underline" onClick={() => void api.unlinkRecording(marker.id)}>
            Unlink
          </button>
        </div>
      )}
      {found && (
        <>
          <label className="flex items-center gap-2 text-gray-300">
            <input type="checkbox" checked={useNames} onChange={(e) => setUseNames(e.target.checked)} />
            Also use the catalogue's title and artist for the track
          </label>
          <div className="min-h-0 overflow-y-auto rounded border border-line" data-testid="recording-results">
            {found.length === 0 && <div className="p-3 text-gray-400">Nothing found. Live-only songs are often not catalogued: keep your own title.</div>}
            {found.map((c) => (
              <div key={c.id} className="flex items-center gap-3 border-b border-white/5 px-3 py-1.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-gray-100">
                    {c.title} <span className="text-gray-400">· {c.artist}</span>
                    {c.live && <span className="ml-2 rounded bg-amber-500/20 px-1.5 text-xs text-amber-300">live</span>}
                  </div>
                  <div className="truncate text-xs text-gray-500">{[c.release, c.date, c.disambiguation].filter(Boolean).join(' · ')}</div>
                </div>
                {c.length !== undefined && <span className="tabular-nums text-gray-500">{mmss(c.length)}</span>}
                <button className={button} onClick={() => void link(c)}>
                  Link
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
