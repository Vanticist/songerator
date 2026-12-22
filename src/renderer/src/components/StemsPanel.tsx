/**
 * Stems: separate songs into vocals, drums, bass, guitar, keys and the rest (on this computer),
 * then mute, solo or turn them up while listening or playing along, and export them.
 */
import { useState } from 'react';
import type { Project, StemsStatus, StemsTrack, ToolInfo } from '../../../shared/api';
import { STEMS_BYTES_PER_SECOND, mixerIsNeutral, stemGains, type Mixer as MixerState } from '../../../core/stems/types';
import type { Player } from '../lib/player';
import { useTrackAt } from '../lib/useTrackAt';
import { Mixer } from './Mixer';
import { SongChooser } from './SongChooser';
import { ToolConsentDialog } from './ToolConsent';

const api = window.api;

interface Props {
  project: Project;
  player: Player;
  stems: StemsTrack[];
  status: StemsStatus | null;
  mixer: MixerState;
  onMixer: (m: MixerState) => void;
  /** After stems were deleted. */
  onChanged: () => void;
  onError: (m: string) => void;
  onInfo: (m: string) => void;
}

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

export function StemsPanel({ project, player, stems, status, mixer, onMixer, onChanged, onError, onInfo }: Props) {
  const sr = project.source.sampleRate;
  const index = useTrackAt(project, player);
  const marker = project.markers[index];
  const done = new Set(stems.map((s) => s.trackId));
  const has = !!marker && done.has(marker.id);
  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [consent, setConsent] = useState<ToolInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const used = stems.reduce((n, s) => n + s.bytes, 0);

  const tracks = project.markers.map((m, i) => ({
    id: m.id,
    n: i + 1,
    title: m.title || 'Untitled',
    excluded: m.excluded,
    start: m.sample / sr,
    end: (project.markers[i + 1]?.sample ?? project.source.totalSamples) / sr,
    done: done.has(m.id),
  }));

  const separate = async (ids: string[]) => {
    setPending(ids);
    const r = await api.separateStems(ids);
    if (r.ok) {
      setChoosing(false);
      return onInfo(`Separating ${ids.length} song${ids.length === 1 ? '' : 's'} in the background.`);
    }
    if (r.needsTools) {
      const { info } = await api.toolStatus();
      setConsent(r.needsTools.map((id) => info[id]));
    } else onError(r.error);
  };

  const exportThis = async () => {
    if (!marker) return;
    setBusy(true);
    const r = await api.exportStems([marker.id], mixerIsNeutral(mixer) ? null : stemGains(mixer));
    setBusy(false);
    if (r.ok) onInfo(`Exported ${r.files} files to ${r.folder}`);
    else onError(r.error);
  };

  const remove = async (ids: string[] | null) => {
    const r = await api.deleteStems(ids);
    onChanged();
    if (!r.ok) return onError(r.error);
    onInfo(ids ? 'Stems of this song deleted.' : 'All stems deleted.');
  };

  const button = 'rounded bg-white/5 px-2 py-0.5 hover:bg-white/10 disabled:opacity-40';
  return (
    <div data-testid="stems-panel" className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1.5 text-xs text-gray-300">
        <span className="font-medium text-gray-100">
          Stems · {index + 1}. {marker?.title || 'Untitled'}
        </span>
        {has && (
          <span data-testid="stems-playing" className="text-gray-400">
            {player.playingStems ? 'playing the stems' : mixerIsNeutral(mixer) ? 'playing the original' : ''}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5">
          {status?.running ? (
            <>
              <span className="text-gray-400">
                {status.stage} {Math.round(status.fraction * 100)}%
              </span>
              <button className={button} onClick={() => void api.cancelStems()}>
                Stop
              </button>
            </>
          ) : (
            <>
              {marker && !has && (
                <button
                  data-testid="stems-separate"
                  className="rounded bg-accent-600 px-2.5 py-0.5 font-medium text-white hover:bg-accent-500"
                  onClick={() => void separate([marker.id])}
                  title="Separate the song under the playhead into its instruments"
                >
                  Separate this song
                </button>
              )}
              <button data-testid="stems-choose" className={button} onClick={() => setChoosing(true)}>
                Choose songs…
              </button>
            </>
          )}
          {has && (
            <button
              data-testid="stems-export"
              className={button}
              disabled={busy}
              onClick={() => void exportThis()}
              title="Each instrument, and your mix if you changed it, as ALAC files"
            >
              {busy ? 'Exporting…' : 'Export…'}
            </button>
          )}
          {has && !status?.running && (
            <button className={button} onClick={() => void remove([marker.id])} title="Delete this song's stems to free disk space">
              Delete
            </button>
          )}
          {used > 0 && !status?.running && (
            <button className="px-1 text-gray-500 hover:text-gray-300 hover:underline" onClick={() => void remove(null)} title="Delete every song's stems">
              {size(used)} used · delete all
            </button>
          )}
        </span>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center px-3">
        {has ? (
          <Mixer mixer={mixer} onChange={onMixer} />
        ) : (
          <div className="max-w-xl text-center text-sm text-gray-400">
            {status?.running
              ? 'This song is not separated yet; its instruments appear here when it is done.'
              : 'Separate a song to mute, solo or turn up its vocals, drums, bass, guitar, keys and the rest. It runs on this computer, about half as fast as the song plays; nothing is uploaded.'}
          </div>
        )}
      </div>

      {choosing && (
        <SongChooser
          testId="stems-chooser"
          title="Which songs should be separated?"
          hint="Separating takes a while (about half the song's length on the processor) and needs disk space, so pick the songs you want."
          verb="Separate"
          extra={(s) => `about ${size(s * STEMS_BYTES_PER_SECOND)} of disk space`}
          tracks={tracks}
          current={index}
          onCancel={() => setChoosing(false)}
          onStart={(ids) => void separate(ids)}
        />
      )}
      {consent && (
        <ToolConsentDialog
          title="Instruments"
          tools={consent}
          intro="To separate instruments, Songerator needs this model (it runs on this computer):"
          onCancel={() => setConsent(null)}
          onDone={() => {
            setConsent(null);
            void separate(pending);
          }}
        />
      )}
    </div>
  );
}
