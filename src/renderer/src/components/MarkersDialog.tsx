/**
 * Import and export markers (FR-10): paste a tracklist or load a CUE sheet / Audacity labels,
 * preview what will be imported, then replace or add. Export to the same three formats.
 */
import { useEffect, useMemo, useState } from 'react';
import { parseMarkers, writeTracklist, type MarkerFormat } from '../../../core/markersIO';
import type { Project } from '../../../shared/api';
import { formatTime } from '../../../core/time';

const api = window.api;

const FORMAT_NAME: Record<MarkerFormat, string> = { tracklist: 'Tracklist', audacity: 'Audacity labels', cue: 'CUE sheet' };

interface Props {
  project: Project;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (msg: string) => void;
}

export function MarkersDialog({ project, onClose, onDone, onError }: Props) {
  const [tab, setTab] = useState<'import' | 'export'>('import');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const onlyFirst = project.markers.length === 1;
  const [mode, setMode] = useState<'replace' | 'add'>('replace');
  const [applyAlbum, setApplyAlbum] = useState(true);
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(() => (text.trim() ? parseMarkers(text) : null), [text]);
  const totalSec = project.source.totalSamples / project.source.sampleRate;
  const usable = parsed ? parsed.markers.filter((m) => m.seconds < totalSec).length : 0;
  const albumFields = parsed ? Object.entries(parsed.album).filter(([, v]) => v !== undefined && v !== '') : [];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const doImport = async () => {
    if (!parsed) return;
    setBusy(true);
    const r = await api.importMarkers({ markers: parsed.markers, album: parsed.album }, { mode, applyAlbum });
    setBusy(false);
    if (!r.ok) return onError(r.error);
    onDone(`Imported ${r.imported} markers${r.outside ? ` (${r.outside} past the end of the recording skipped)` : ''}.`);
  };

  const doExport = async (format: MarkerFormat) => {
    const r = await api.exportMarkers(format);
    if (!r.ok) return onError(r.error);
    if (r.path) onDone(`Saved ${FORMAT_NAME[format]}: ${r.path}`);
  };

  const tabBtn = (t: typeof tab, label: string) => (
    <button className={`rounded px-3 py-1 text-sm ${tab === t ? 'bg-white/10 text-gray-100' : 'text-gray-400 hover:text-gray-200'}`} onClick={() => setTab(t)}>
      {label}
    </button>
  );

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
      <div className="w-[640px] max-w-[95vw] rounded-lg bg-raised p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()} data-testid="markers-dialog">
        <div className="mb-3 flex items-center gap-2">
          <div className="mr-3 text-base text-gray-100">Markers</div>
          {tabBtn('import', 'Import')}
          {tabBtn('export', 'Export')}
        </div>

        {tab === 'import' ? (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between text-xs text-gray-500">
              <span>Paste a tracklist ("0:00 Intro", "4:32 Song Two" …), or load a CUE sheet or Audacity labels.</span>
              <button
                className="shrink-0 rounded bg-white/5 px-2.5 py-1 text-sm text-gray-200 hover:bg-white/10"
                onClick={() =>
                  void api.pickMarkerFile().then((f) => {
                    if (f) {
                      setText(f.text);
                      setFileName(f.name);
                    }
                  })
                }
              >
                Load file…
              </button>
            </div>
            <textarea
              data-testid="markers-text"
              autoFocus
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFileName(null);
              }}
              onKeyDown={(e) => e.stopPropagation()}
              spellCheck={false}
              placeholder={'0:00 Intro\n4:32 Song Two\n9:05 Song Three'}
              className="h-36 w-full resize-none rounded bg-black/30 p-2 font-mono text-xs text-gray-200 outline-none ring-1 ring-white/10 focus:ring-accent-500"
            />

            {parsed && (
              <div className="space-y-2">
                <div className="text-xs text-gray-400" data-testid="markers-summary">
                  {FORMAT_NAME[parsed.format]}
                  {fileName ? ` (${fileName})` : ''}: {parsed.markers.length} marker{parsed.markers.length === 1 ? '' : 's'}
                  {parsed.skipped.length ? `, ${parsed.skipped.length} line${parsed.skipped.length === 1 ? '' : 's'} without a time skipped` : ''}
                </div>
                <div className="max-h-36 overflow-auto rounded bg-black/20 text-xs">
                  <table className="w-full tabular">
                    <tbody>
                      {parsed.markers.map((m, i) => (
                        <tr key={i} className={`border-b border-white/5 ${m.seconds >= totalSec ? 'text-red-300/70 line-through' : ''}`}>
                          <td className="w-24 px-2 py-0.5 text-gray-400">{formatTime(m.seconds)}</td>
                          <td className="px-2 py-0.5 text-gray-200">{m.title || <span className="text-gray-600">(no title)</span>}</td>
                          <td className="px-2 py-0.5 text-gray-500">{m.artist ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                Replace {onlyFirst ? 'markers' : `the ${project.markers.length} markers`}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={mode === 'add'} onChange={() => setMode('add')} />
                Add to them
              </label>
              {albumFields.length > 0 && (
                <label className="flex items-center gap-1.5" title={albumFields.map(([k, v]) => `${k}: ${v}`).join(', ')}>
                  <input type="checkbox" checked={applyAlbum} onChange={(e) => setApplyAlbum(e.target.checked)} />
                  Fill empty album fields
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10" onClick={onClose}>
                Cancel
              </button>
              <button
                data-testid="markers-import"
                disabled={busy || !usable}
                className="rounded bg-accent-600 px-4 py-1.5 text-white hover:bg-accent-500 disabled:opacity-40"
                onClick={() => void doImport()}
              >
                Import {usable || ''} marker{usable === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="text-xs text-gray-500">Save the {project.markers.length} markers with their titles. Times in CUE sheets are rounded to 1/75 s.</div>
            <div className="grid grid-cols-3 gap-2">
              {(['cue', 'audacity', 'tracklist'] as const).map((f) => (
                <button key={f} className="rounded bg-white/5 px-3 py-3 hover:bg-white/10" onClick={() => void doExport(f)}>
                  {FORMAT_NAME[f]}…
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <button
                className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10"
                onClick={() =>
                  void api.copyText(writeTracklist(project.markers, project.source.sampleRate)).then(() => onDone('Tracklist copied to the clipboard.'))
                }
              >
                Copy tracklist
              </button>
              <button className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
