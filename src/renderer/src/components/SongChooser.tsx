/** A checklist of the recording's songs, for choosing which to analyse or separate. */
import { useState } from 'react';

export interface ChooserTrack {
  id: string;
  n: number;
  title: string;
  excluded: boolean;
  start: number;
  end: number;
  done: boolean;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Pick songs for slow work (chords, stems). Done songs are marked; excluded tracks (talk, tuning) start unticked. */
export function SongChooser({
  testId,
  title,
  hint,
  verb,
  extra,
  tracks,
  current,
  onStart,
  onCancel,
}: {
  testId: string;
  title: string;
  hint: string;
  /** The start button's verb: "Analyse 3 songs". */
  verb: string;
  /** Shown next to the start button, from the chosen length in seconds (e.g. disk space). */
  extra?: (seconds: number) => string;
  tracks: ChooserTrack[];
  current: number;
  onStart: (ids: string[]) => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(tracks.filter((t, i) => !t.done && i === current).map((t) => t.id)));
  const toggle = (id: string) => setPicked((p) => new Set(p.has(id) ? [...p].filter((x) => x !== id) : [...p, id]));
  const todo = tracks.filter((t) => picked.has(t.id) && !t.done);
  const seconds = todo.reduce((n, t) => n + t.end - t.start, 0);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50" onClick={onCancel}>
      <div
        data-testid={testId}
        className="flex max-h-[70vh] w-[520px] flex-col rounded-lg bg-raised p-4 text-sm shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 text-base font-medium text-gray-100">{title}</div>
        <div className="mb-3 text-gray-400">{hint}</div>
        <div className="mb-2 flex gap-2 text-xs">
          <button
            className="rounded bg-white/5 px-2 py-0.5 hover:bg-white/10"
            onClick={() => setPicked(new Set(tracks.filter((t) => !t.excluded && !t.done).map((t) => t.id)))}
          >
            All songs not done
          </button>
          <button className="rounded bg-white/5 px-2 py-0.5 hover:bg-white/10" onClick={() => setPicked(new Set())}>
            None
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto rounded border border-line">
          {tracks.map((t) => (
            <label key={t.id} className={`flex items-center gap-2 border-b border-white/5 px-2 py-1 ${t.done ? 'text-gray-500' : 'text-gray-200'}`}>
              <input type="checkbox" disabled={t.done} checked={t.done || picked.has(t.id)} onChange={() => toggle(t.id)} />
              <span className="w-6 text-right tabular-nums text-gray-500">{t.n}</span>
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              {t.excluded && <span className="text-xs text-gray-500">excluded</span>}
              <span className="tabular-nums text-gray-500">{mmss(t.end - t.start)}</span>
              <span className="w-10 text-xs">{t.done ? '✓ done' : ''}</span>
            </label>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-end gap-2">
          {extra && todo.length > 0 && <span className="mr-auto text-xs text-gray-400">{extra(seconds)}</span>}
          <button className="rounded bg-white/5 px-3 py-1 hover:bg-white/10" onClick={onCancel}>
            Cancel
          </button>
          <button
            data-testid={`${testId}-start`}
            disabled={!todo.length}
            className="rounded bg-accent-600 px-3 py-1 font-medium text-white hover:bg-accent-500 disabled:opacity-40"
            onClick={() => onStart(todo.map((t) => t.id))}
          >
            {verb} {todo.length} song{todo.length === 1 ? '' : 's'} ({mmss(seconds)})
          </button>
        </div>
      </div>
    </div>
  );
}
