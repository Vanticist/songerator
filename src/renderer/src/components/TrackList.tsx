/** Track list (FR-06, FR-07): number, title, start, duration, excluded. Click a row to seek there. */
import { BadgeCheck, ScanSearch } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditField } from './EditField';
import { getSegments, type Segment } from '../../../core/model';
import type { MarkerFields, Project, Transcript } from '../../../shared/api';
import { searchLine, wordsBetween } from '../../../core/lyrics';
import { formatSample, MARKER_COLORS } from '../lib/format';

export interface TrackListHandle {
  /** Focus the title field of a track (Enter = rename). */
  rename(markerId: string): void;
}

interface Props {
  project: Project;
  selectedId: string | null;
  onSelect: (id: string, sample: number) => void;
  onUpdate: (id: string, fields: MarkerFields) => void;
  /** When present, a Lyrics column shows what was sung in each track. */
  transcript?: Transcript | null;
  onLookUp?: (line: string) => void;
  /** Open Identify for a track (milestone 15). */
  onIdentify?: (markerId: string) => void;
}

export const TrackList = forwardRef<TrackListHandle, Props>(function TrackList(
  { project, selectedId, onSelect, onUpdate, transcript, onLookUp, onIdentify },
  ref,
) {
  const segments = getSegments(project);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const rows = useRef(new Map<string, HTMLTableRowElement>());
  const sr = project.source.sampleRate;
  let n = 0;

  useImperativeHandle(ref, () => ({
    rename(id) {
      const el = inputs.current.get(id);
      el?.focus();
      el?.select();
    },
  }));

  useEffect(() => {
    if (selectedId) rows.current.get(selectedId)?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  return (
    <div className="h-full overflow-auto">
      <table className="w-full border-collapse text-left tabular" data-testid="track-list">
        <thead className="sticky top-0 bg-surface text-xs uppercase tracking-wide text-gray-500">
          <tr>
            <th className="w-12 px-3 py-1.5 font-medium">#</th>
            <th className="px-2 py-1.5 font-medium">Title</th>
            <th className="w-48 px-2 py-1.5 font-medium">Artist</th>
            {transcript ? (
              <th className="w-72 px-2 py-1.5 font-medium" title="What speech recognition heard in each track">
                Lyrics
              </th>
            ) : (
              <th className="w-48 px-2 py-1.5 font-medium">Comment</th>
            )}
            <th className="w-32 px-2 py-1.5 font-medium">Start</th>
            <th className="w-28 px-2 py-1.5 font-medium">Duration</th>
            <th className="w-20 px-2 py-1.5 text-center font-medium" title="Excluded segments are not exported (X)">
              Skip
            </th>
          </tr>
        </thead>
        <tbody>
          {segments.map((seg) => {
            const marker = project.markers[seg.index]!;
            const num = seg.excluded ? null : ++n;
            const lines = transcript ? wordsBetween(transcript, seg.start / sr, seg.end / sr) : null;
            return (
              <Row
                key={seg.markerId}
                seg={seg}
                num={num}
                color={MARKER_COLORS[marker.origin] ?? MARKER_COLORS.user!}
                selected={seg.markerId === selectedId}
                sr={sr}
                albumArtist={project.album.albumArtist}
                rowRef={(el) => (el ? rows.current.set(seg.markerId, el) : rows.current.delete(seg.markerId))}
                inputRef={(el) => (el ? inputs.current.set(seg.markerId, el) : inputs.current.delete(seg.markerId))}
                onSelect={() => onSelect(seg.markerId, seg.start)}
                onUpdate={(f) => onUpdate(seg.markerId, f)}
                lyrics={lines ? { text: lines.map((l) => l.text).join(' / '), search: searchLine(lines) } : null}
                onLookUp={onLookUp}
                linked={!!marker.link}
                onIdentify={onIdentify && (() => onIdentify(seg.markerId))}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
});

interface RowProps {
  seg: Segment;
  num: number | null;
  color: string;
  selected: boolean;
  sr: number;
  albumArtist: string;
  rowRef: (el: HTMLTableRowElement | null) => void;
  inputRef: (el: HTMLInputElement | null) => void;
  onSelect: () => void;
  onUpdate: (fields: MarkerFields) => void;
  lyrics: { text: string; search: string | null } | null;
  onLookUp?: (line: string) => void;
  linked: boolean;
  onIdentify?: () => void;
}

const CELL = 'w-full rounded bg-transparent px-1.5 py-0.5 outline-none placeholder:text-gray-600 focus:bg-black/40 focus:ring-1 focus:ring-accent-500';

function Row({ seg, num, color, selected, sr, albumArtist, rowRef, inputRef, onSelect, onUpdate, lyrics, onLookUp, linked, onIdentify }: RowProps) {
  return (
    <tr
      ref={rowRef}
      data-testid="track-row"
      data-marker-id={seg.markerId}
      data-start={seg.start}
      onMouseDown={onSelect}
      className={`cursor-pointer border-b border-white/5 ${selected ? 'bg-accent-500/20' : 'hover:bg-white/5'} ${seg.excluded ? 'text-gray-500' : ''}`}
    >
      <td className="px-3 py-1">
        <span className="mr-2 inline-block h-2.5 w-1 rounded-sm align-middle" style={{ background: color }} />
        <span data-testid="track-number">{num ?? '–'}</span>
      </td>
      <td className="px-2 py-1">
        <div className="flex items-center gap-1">
          <EditField
            testId="track-title"
            inputRef={inputRef}
            value={seg.title}
            placeholder={num ? `Track ${num}` : 'Excluded'}
            className={`${CELL} ${seg.excluded ? 'line-through' : ''}`}
            onCommit={(title) => onUpdate({ title })}
          />
          {onIdentify && (
            <button
              tabIndex={-1}
              data-testid="track-identify"
              aria-label="Identify"
              title={linked ? 'Identified on MusicBrainz: click to change' : 'Identify: search MusicBrainz for this song'}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={onIdentify}
              className={`shrink-0 rounded-md p-1 hover:bg-white/10 ${linked ? 'text-accent-300' : 'text-gray-500 hover:text-gray-200'}`}
            >
              {linked ? <BadgeCheck size={15} strokeWidth={1.75} /> : <ScanSearch size={15} strokeWidth={1.75} />}
            </button>
          )}
        </div>
      </td>
      <td className="px-2 py-1">
        <EditField
          testId="track-artist"
          value={seg.artist ?? ''}
          placeholder={albumArtist || 'Album artist'}
          className={CELL}
          onCommit={(a) => onUpdate({ artist: a.trim() ? a : null })}
        />
      </td>
      {lyrics ? (
        <td className="max-w-0 px-2 py-1 text-xs text-gray-400" data-testid="track-lyrics">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate" title={lyrics.text}>
              {lyrics.text || <span className="text-gray-600">no words heard</span>}
            </span>
            {lyrics.search && onLookUp && (
              <button
                className="shrink-0 rounded bg-white/5 px-1.5 text-gray-300 hover:bg-white/15"
                title={`Search the web for "${lyrics.search}" lyrics`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => onLookUp(lyrics.search!)}
              >
                Look up
              </button>
            )}
          </div>
        </td>
      ) : (
        <td className="px-2 py-1">
          <EditField
            testId="track-comment"
            className={CELL}
            value={seg.comment ?? ''}
            placeholder=""
            onCommit={(c) => onUpdate({ comment: c.trim() ? c : null })}
          />
        </td>
      )}
      <td className="px-2 py-1 text-gray-400" data-testid="track-start">
        {formatSample(seg.start, sr)}
      </td>
      <td className="px-2 py-1 text-gray-400">{formatSample(seg.end - seg.start, sr)}</td>
      <td className="px-2 py-1 text-center">
        <input
          type="checkbox"
          checked={seg.excluded}
          onChange={(e) => onUpdate({ excluded: e.target.checked })}
          onMouseDown={(e) => e.stopPropagation()}
          className="accent-red-500"
        />
      </td>
    </tr>
  );
}
