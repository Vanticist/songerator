/** Export window (FR-12, FR-13): where to, Apple Music, progress, and a summary of what happened. */
import { useEffect, useState } from 'react';
import type { ExportInfo, ExportOutcome, ExportProgressEvent } from '../../../shared/api';
import { formatSample } from '../lib/format';

const api = window.api;

interface Props {
  sampleRate: number;
  onClose: () => void;
}

type Stage = { kind: 'setup' } | { kind: 'running'; progress: ExportProgressEvent | null } | { kind: 'finished'; outcome: ExportOutcome };

const PHASE_LABEL: Record<ExportProgressEvent['phase'], string> = {
  encoding: 'Encoding Apple Lossless',
  verifying: 'Checking every sample against the original',
  oneFile: 'Writing the one-file album with chapters',
  importing: 'Adding to Apple Music',
  done: 'Done',
};

export function ExportDialog({ sampleRate, onClose }: Props) {
  const [info, setInfo] = useState<ExportInfo | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'setup' });
  const [confirmReplace, setConfirmReplace] = useState(false);

  const refresh = () => void api.getExportInfo().then(setInfo);
  useEffect(refresh, []);
  useEffect(() => api.onExportProgress((p) => setStage((s) => (s.kind === 'running' ? { kind: 'running', progress: p } : s))), []);

  const start = async () => {
    if (!info) return;
    if (info.existing > 0 && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    setStage({ kind: 'running', progress: null });
    const outcome = await api.exportAlbum();
    setStage({ kind: 'finished', outcome });
  };

  const running = stage.kind === 'running';
  const close = () => !running && onClose();

  useEffect(() => {
    // The app's own shortcuts are switched off while this window is open (see App).
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60" onMouseDown={close}>
      <div className="w-[620px] max-w-[95vw] rounded-lg bg-raised p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()} data-testid="export-dialog">
        <div className="mb-4 text-base text-gray-100">Export album</div>

        {!info && stage.kind === 'setup' && <div className="text-gray-400">Preparing…</div>}

        {info && stage.kind === 'setup' && (
          <div className="space-y-4 text-sm">
            <div>
              <div className="mb-1 text-[11px] uppercase tracking-wide text-gray-500">Save to</div>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1 truncate rounded bg-black/30 px-2 py-1 text-gray-300" title={info.albumDir} data-testid="export-album-dir">
                  {info.albumDir}
                </div>
                <button className="rounded bg-white/5 px-2.5 py-1 hover:bg-white/10" onClick={() => void api.chooseExportDir().then((d) => d && refresh())}>
                  Change…
                </button>
              </div>
            </div>

            <div className="max-h-40 overflow-auto rounded bg-black/20 text-xs">
              <table className="w-full tabular">
                <tbody>
                  {info.tracks.map((t) => (
                    <tr key={t.fileName} className="border-b border-white/5">
                      <td className="px-2 py-0.5 text-gray-300">{t.fileName}</td>
                      <td className="px-2 py-0.5 text-gray-500">{t.artist}</td>
                      <td className="px-2 py-0.5 text-right text-gray-500">{formatSample(t.samples, sampleRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded bg-black/20 p-2.5">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  data-testid="export-apple-music"
                  checked={info.addToAppleMusic}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setInfo({ ...info, addToAppleMusic: v });
                    void api.setExportOptions({ addToAppleMusic: v }).then(refresh);
                  }}
                />
                <span className="text-gray-200">Add to Apple Music</span>
              </label>
              {info.addToAppleMusic && (
                <div className="mt-1.5 pl-6 text-xs text-gray-500">
                  {info.watchFolder ? (
                    <span title={info.watchFolder}>Through its watch folder: {info.watchFolder}</span>
                  ) : info.watchFolderCandidates.length > 1 ? (
                    <div className="space-y-1">
                      <div className="text-amber-300">Several "Automatically Add to Music" folders were found. Which one does Apple Music use?</div>
                      {info.watchFolderCandidates.map((c) => (
                        <button
                          key={c}
                          className="block truncate text-left text-accent-300 hover:underline"
                          onClick={() => void api.setExportOptions({ watchFolder: c }).then(refresh)}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className="text-amber-300">
                      Apple Music's "Automatically Add to Music" folder was not found.{' '}
                      <button className="text-accent-300 hover:underline" onClick={() => void api.chooseWatchFolder().then((d) => d && refresh())}>
                        Choose it…
                      </button>{' '}
                      (Apple Music → Settings → Files shows the Media folder that contains it.)
                    </span>
                  )}
                </div>
              )}
            </div>

            <label className="flex items-start gap-2 rounded bg-black/20 p-2.5">
              <input
                type="checkbox"
                className="mt-1"
                data-testid="export-one-file"
                checked={info.oneFile}
                onChange={(e) => {
                  const v = e.target.checked;
                  setInfo({ ...info, oneFile: v });
                  void api.setExportOptions({ oneFile: v }).then(refresh);
                }}
              />
              <span>
                <span className="text-gray-200">Also save as one file with chapters, as </span>
                <select
                  data-testid="export-one-file-format"
                  value={info.oneFileFormat}
                  onChange={(e) => {
                    const v = e.target.value as 'm4a' | 'm4b';
                    setInfo({ ...info, oneFileFormat: v, oneFile: true });
                    void api.setExportOptions({ oneFileFormat: v, oneFile: true }).then(refresh);
                  }}
                  className="rounded bg-white/5 px-1 text-gray-200"
                >
                  <option value="m4a" className="bg-raised">
                    .m4a (music players)
                  </option>
                  <option value="m4b" className="bg-raised">
                    .m4b (audiobook players)
                  </option>
                </select>
                <span className="block text-xs text-gray-500" title={info.oneFileDir}>
                  The whole show as one file with a chapter per track you can skip between, plus a CUE sheet. .m4a: VLC, foobar2000, mpv. .m4b: Apple Books and
                  audiobook apps, which also remember where you stopped. Saved separately and not added to Apple Music.
                </span>
              </span>
            </label>

            {info.warnings.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-5 text-xs text-amber-200/80" data-testid="export-warnings">
                {info.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}

            {confirmReplace && (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-100">
                {info.existing} of these files already exist in that folder. Export again to replace them.
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10" onClick={onClose}>
                Cancel
              </button>
              <button data-testid="export-start" className="rounded bg-accent-600 px-4 py-1.5 text-white hover:bg-accent-500" onClick={() => void start()}>
                {confirmReplace ? 'Replace and export' : `Export ${info.tracks.length} tracks`}
              </button>
            </div>
          </div>
        )}

        {stage.kind === 'running' && (
          <div className="space-y-2 text-sm" data-testid="export-progress">
            <div className="text-gray-300">{stage.progress ? PHASE_LABEL[stage.progress.phase] : 'Starting…'}</div>
            <div className="h-1.5 overflow-hidden rounded bg-white/10">
              <div
                className="h-full bg-accent-500 transition-[width]"
                style={{ width: `${stage.progress && stage.progress.total ? Math.round((stage.progress.done / stage.progress.total) * 100) : 3}%` }}
              />
            </div>
            <div className="text-xs text-gray-500">
              {stage.progress ? `${stage.progress.done} of ${stage.progress.total}${stage.progress.file ? ` · ${stage.progress.file}` : ''}` : ''}
            </div>
          </div>
        )}

        {stage.kind === 'finished' && (
          <div className="space-y-3 text-sm" data-testid="export-summary">
            {stage.outcome.ok ? (
              <>
                <div className="text-green-300">
                  Exported {stage.outcome.files.length} tracks in {stage.outcome.seconds.toFixed(1)} s. Every sample checked against the original:{' '}
                  {stage.outcome.verifiedSamples.toLocaleString()} samples, identical apart from the album's edge fades.
                </div>
                {stage.outcome.oneFile && (
                  <div className="text-green-300" data-testid="export-one-file-status">
                    Also saved as one file with {stage.outcome.files.length} chapters and a CUE sheet, checked the same way:{' '}
                    <button
                      className="text-accent-300 hover:underline"
                      onClick={() => stage.outcome.ok && stage.outcome.oneFile && void api.openFolder(stage.outcome.oneFile.path.replace(/[\\/][^\\/]+$/, ''))}
                    >
                      open its folder
                    </button>
                  </div>
                )}
                {stage.outcome.appleMusic && (
                  <div data-testid="export-apple-status" className={stage.outcome.appleMusic.status === 'imported' ? 'text-green-300' : 'text-amber-200'}>
                    {stage.outcome.appleMusic.message}
                    {'rejected' in stage.outcome.appleMusic && stage.outcome.appleMusic.rejected.length > 0 && (
                      <ul className="mt-1 list-disc pl-5 text-xs">
                        {stage.outcome.appleMusic.rejected.map((r) => (
                          <li key={r.file}>
                            {r.file.split(/[\\/]/).pop()}: {r.reason}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <div className="text-xs text-gray-500">Syncing to an iPhone with "Convert higher bit rate songs to AAC" turned on can bring the gaps back.</div>
                <div className="flex justify-end gap-2">
                  <button
                    className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10"
                    onClick={() => stage.outcome.ok && void api.openFolder(stage.outcome.albumDir)}
                  >
                    Open folder
                  </button>
                  <button className="rounded bg-accent-600 px-4 py-1.5 text-white hover:bg-accent-500" onClick={onClose}>
                    Done
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="whitespace-pre-wrap text-red-300" data-testid="export-error">
                  Export failed: {stage.outcome.error}
                </div>
                <div className="flex justify-end">
                  <button className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10" onClick={onClose}>
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
