/**
 * Review songs recognised from their lyrics: one row per track with the match (or an
 * alternative), ticked rows are applied as one undo step.
 */
import { useMemo, useState } from 'react';
import type { IdentifyRow, SongMatch } from '../../../shared/api';

interface Props {
  rows: IdentifyRow[];
  albumArtist: string;
  mainArtist: string | null;
  onApply: (titles: { id: string; title: string }[], albumArtist?: string) => void;
  onBack: () => void;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const strength = (m: SongMatch) => (m.score >= 0.6 ? 'strong' : 'likely');

export function IdentifyResults({ rows, albumArtist, mainArtist, onApply, onBack }: Props) {
  // Chosen song per track: index into [match, ...alternatives], or -1 for none.
  const [choice, setChoice] = useState<Record<string, number>>(() => Object.fromEntries(rows.map((r) => [r.markerId, r.match ? 0 : -1])));
  // Ticked by default: untitled tracks with a match.
  const [ticked, setTicked] = useState<Record<string, boolean>>(() => Object.fromEntries(rows.map((r) => [r.markerId, !!r.match && !r.currentTitle.trim()])));
  const offerArtist = !albumArtist.trim() && !!mainArtist;
  const [setArtist, setSetArtist] = useState(offerArtist);
  const songs = (r: IdentifyRow) => (r.match ? [r.match, ...r.alternatives] : []);
  const found = rows.filter((r) => r.match).length;

  const apply = useMemo(
    () =>
      rows.flatMap((r) => {
        const s = songs(r)[choice[r.markerId] ?? -1];
        return ticked[r.markerId] && s && !same(s.title, r.currentTitle) ? [{ id: r.markerId, title: s.title }] : [];
      }),
    [rows, choice, ticked],
  );

  return (
    <div className="space-y-3 text-sm" data-testid="identify-results">
      <div className="text-gray-300">
        Found {found} of {rows.length} songs. Tick the titles to use; nothing changes until you apply.
      </div>
      <div className="max-h-[50vh] overflow-auto rounded bg-black/20">
        <table className="w-full text-left">
          <tbody>
            {rows.map((r) => {
              const list = songs(r);
              const cur = list[choice[r.markerId] ?? -1];
              return (
                <tr key={r.markerId} className="border-b border-white/5 align-top" data-testid="identify-row">
                  <td className="w-8 px-2 py-1.5">
                    <input
                      type="checkbox"
                      className="accent-accent-500"
                      disabled={!cur}
                      checked={!!ticked[r.markerId] && !!cur}
                      onChange={(e) => setTicked({ ...ticked, [r.markerId]: e.target.checked })}
                    />
                  </td>
                  <td className="w-8 py-1.5 text-gray-500 tabular">{r.number}</td>
                  <td className="py-1.5 pr-2">
                    {list.length > 1 ? (
                      <select
                        value={choice[r.markerId]}
                        onChange={(e) => setChoice({ ...choice, [r.markerId]: Number(e.target.value) })}
                        className="w-full rounded bg-black/30 px-1 py-0.5"
                      >
                        {list.map((s, i) => (
                          <option key={i} value={i} className="bg-raised">
                            {s.title} — {s.artist}
                          </option>
                        ))}
                      </select>
                    ) : cur ? (
                      <span data-testid="identify-title">
                        {cur.title} <span className="text-gray-500">— {cur.artist}</span>
                      </span>
                    ) : (
                      <span className="text-gray-600">not found</span>
                    )}
                    {r.currentTitle.trim() && <div className="text-xs text-gray-500">now: {r.currentTitle}</div>}
                  </td>
                  <td className="w-16 py-1.5 pr-2 text-right text-xs text-gray-500">{cur ? strength(cur) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {offerArtist && (
        <label className="flex items-center gap-2 text-gray-300">
          <input type="checkbox" className="accent-accent-500" checked={setArtist} onChange={(e) => setSetArtist(e.target.checked)} />
          Set the album artist to {mainArtist}
        </label>
      )}
      <div className="text-xs text-gray-500">Song data from lrclib.net. Live versions keep their own track artist (the album artist).</div>
      <div className="flex justify-end gap-2">
        <button className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10" onClick={onBack}>
          Back
        </button>
        <button
          data-testid="identify-apply"
          disabled={!apply.length && !(offerArtist && setArtist)}
          className="rounded bg-accent-600 px-4 py-1.5 text-white hover:bg-accent-500 disabled:opacity-50"
          onClick={() => onApply(apply, offerArtist && setArtist ? mainArtist : undefined)}
        >
          Apply {apply.length} title{apply.length === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  );
}
