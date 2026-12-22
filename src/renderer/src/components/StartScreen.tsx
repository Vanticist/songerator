/**
 * The start screen (milestone 13): two ways in. Listen opens a recording to experience it
 * (lyrics, chords, instruments) with nothing to name or save; Make an album opens one to split,
 * name and export, saved as a .sgtr. Below: recent albums, albums to recover after a crash, and
 * the space the library of worked-out data takes.
 */
import { Disc3, FolderOpen, Headphones, History, Link, LifeBuoy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { APP_NAME } from '../../../core/names';
import type { RecentAlbum, RecoveryItem } from '../../../shared/api';
import { formatBytes } from './ToolConsent';
import { ICON } from './ToolbarButton';

const api = window.api;

interface Props {
  onListen: () => void;
  onMakeAlbum: () => void;
  onOpenAlbum: () => void;
  onOpenLink: () => void;
  openPath: (path: string) => void;
  onRecover: (file: string) => void;
}

function when(ms: number): string {
  return ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

export function StartScreen({ onListen, onMakeAlbum, onOpenAlbum, onOpenLink, openPath, onRecover }: Props) {
  const [recent, setRecent] = useState<RecentAlbum[]>([]);
  const [recovery, setRecovery] = useState<RecoveryItem[]>([]);
  const [usage, setUsage] = useState<{ bytes: number; recordings: number } | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    void api.getRecent().then((r) => setRecent(r.filter((x) => x.exists)));
    void api.getRecovery().then(setRecovery);
    void api.getLibraryUsage().then(setUsage);
  }, []);

  const clear = async () => {
    setClearing(true);
    await api.clearLibrary();
    setUsage(await api.getLibraryUsage());
    setClearing(false);
  };

  const card =
    'group flex w-72 flex-col items-start gap-3 rounded-xl border border-line bg-surface p-6 text-left transition-colors hover:border-accent-500/60 hover:bg-raised';
  const cardIcon = 'flex h-10 w-10 items-center justify-center rounded-lg bg-accent-500/15 text-accent-300 group-hover:bg-accent-500 group-hover:text-white';
  const link = 'inline-flex items-center gap-1 text-accent-300 hover:text-accent-300/80 hover:underline';

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 overflow-auto p-8" data-testid="start-screen">
      {recovery.length > 0 && (
        <div className="w-[600px] max-w-full rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-sm" data-testid="recovery">
          <div className="mb-2 flex items-center gap-2 text-amber-200">
            <LifeBuoy {...ICON} />
            Songerator closed before these albums were saved:
          </div>
          {recovery.map((r) => (
            <div key={r.file} className="flex items-center gap-2 py-1">
              <span className="min-w-0 flex-1 truncate text-gray-100">
                {r.name} <span className="text-gray-400">· {when(r.at)}</span>
              </span>
              <button className="rounded-md bg-amber-500/80 px-2.5 py-0.5 text-black hover:bg-amber-400" onClick={() => onRecover(r.file)}>
                Recover
              </button>
              <button
                className="rounded-md bg-white/5 px-2.5 py-0.5 hover:bg-white/10"
                onClick={() => void api.discardRecovery(r.file).then(() => setRecovery((x) => x.filter((y) => y.file !== r.file)))}
              >
                Discard
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="text-center">
        <div className="text-2xl font-semibold tracking-tight text-gray-100">{APP_NAME}</div>
        <div className="mt-1 text-sm text-gray-500">Long recordings, made into songs.</div>
      </div>
      <div className="flex flex-wrap justify-center gap-6">
        <button className={card} onClick={onListen} data-testid="start-listen">
          <span className={cardIcon}>
            <Headphones {...ICON} size={20} />
          </span>
          <span className="text-xl text-gray-100">Listen</span>
          <span className="text-sm text-gray-400">Play a recording with its lyrics and chords, and mute or solo the instruments. Nothing to name or save.</span>
        </button>
        <button className={card} onClick={onMakeAlbum} data-testid="start-album">
          <span className={cardIcon}>
            <Disc3 {...ICON} size={20} />
          </span>
          <span className="text-xl text-gray-100">Make an album</span>
          <span className="text-sm text-gray-400">Split a concert or set into songs, name them, and export a gapless album.</span>
        </button>
      </div>
      <div className="text-sm text-gray-400">
        Or drop a recording here ·{' '}
        <button className={link} onClick={onOpenAlbum}>
          <FolderOpen {...ICON} size={14} />
          Open an album…
        </button>{' '}
        ·{' '}
        <button className={link} onClick={onOpenLink}>
          <Link {...ICON} size={14} />
          Open a link (Ctrl+L)
        </button>
      </div>

      {recent.length > 0 && (
        <div className="w-[600px] max-w-full" data-testid="recent-albums">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs tracking-wide text-gray-500 uppercase">
            <History {...ICON} size={13} />
            Recent albums
          </div>
          {recent.map((r) => (
            <button
              key={r.path}
              className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-white/5"
              title={r.path}
              onClick={() => openPath(r.path)}
            >
              <span className="text-gray-100">{r.name}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-gray-500">{r.path}</span>
            </button>
          ))}
        </div>
      )}

      {usage && usage.recordings > 0 && (
        <div className="text-xs text-gray-500" data-testid="library-usage">
          Worked-out data (decoded audio, waveforms, lyrics, chords, instruments) for {usage.recordings} recording{usage.recordings === 1 ? '' : 's'}:{' '}
          {formatBytes(usage.bytes)} ·{' '}
          <button className="text-gray-400 hover:text-gray-200 hover:underline" disabled={clearing} onClick={() => void clear()} data-testid="library-clear">
            {clearing ? 'Clearing…' : 'Clear'}
          </button>{' '}
          (it is worked out again when needed; albums are not touched)
        </div>
      )}
    </div>
  );
}
