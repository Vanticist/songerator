/** Album metadata and cover art (FR-08). Each field commits on blur/Enter as one undo step. */
import { useEffect, useState } from 'react';
import { EditField } from './EditField';
import type { AlbumInfo, EditResult, Project } from '../../../shared/api';

const api = window.api;

interface Props {
  project: Project;
  run: (p: Promise<EditResult>) => Promise<EditResult>;
}

function Field(props: { label: string; value: string; placeholder?: string; testId: string; onCommit: (v: string) => void; inputMode?: 'numeric' }) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-[11px] uppercase tracking-wide text-gray-500">{props.label}</span>
      <EditField {...props} className="w-full rounded bg-black/30 px-2 py-1 text-sm outline-none ring-1 ring-white/10 focus:ring-accent-500" />
    </label>
  );
}

export function AlbumPanel({ project, run }: Props) {
  const { album } = project;
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    void api.getCoverUrl().then(setCoverUrl);
  }, [album.coverArt]);

  const update = (fields: Partial<AlbumInfo>) => void run(api.updateAlbum(fields));

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-3" data-testid="album-panel">
      <div className="flex gap-3">
        <div
          data-testid="cover-drop"
          title="Drop an image here, or click to choose one"
          onClick={() =>
            void api.pickCover().then((r) => {
              if (r) void run(Promise.resolve(r));
            })
          }
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOver(false);
            const f = e.dataTransfer.files[0];
            if (f) void run(api.setCover(api.pathForFile(f)));
          }}
          className={`relative flex h-28 w-28 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border text-center text-xs text-gray-500 ${
            dragOver ? 'border-accent-500 bg-accent-500/10' : 'border-dashed border-white/20 hover:border-white/40'
          }`}
        >
          {coverUrl ? (
            <img src={coverUrl} alt="Cover art" className="h-full w-full object-cover" data-testid="cover-image" />
          ) : (
            <span className="px-2">Drop cover art here</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Field label="Album" testId="album-title" value={album.title} placeholder="Album title" onCommit={(title) => update({ title })} />
          <Field
            label="Album artist"
            testId="album-artist"
            value={album.albumArtist}
            placeholder="Artist"
            onCommit={(albumArtist) => update({ albumArtist })}
          />
        </div>
      </div>
      <div className="flex gap-2">
        <div className="w-24">
          <Field
            label="Year"
            testId="album-year"
            inputMode="numeric"
            value={album.year == null ? '' : String(album.year)}
            placeholder="2026"
            onCommit={(v) => {
              const t = v.trim();
              if (t === '') return update({ year: null });
              const n = Number(t);
              if (Number.isInteger(n) && n >= 1000 && n <= 9999) update({ year: n });
              else void run(Promise.resolve({ ok: false, error: 'Year must be a four-digit number' }));
            }}
          />
        </div>
        <div className="flex-1">
          <Field label="Genre" testId="album-genre" value={album.genre} placeholder="Rock" onCommit={(genre) => update({ genre })} />
        </div>
      </div>
      {album.coverArt && (
        <button tabIndex={-1} onClick={() => update({ coverArt: null })} className="self-start text-xs text-gray-500 hover:text-gray-300">
          Remove cover art
        </button>
      )}
    </div>
  );
}
