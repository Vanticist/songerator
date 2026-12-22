/**
 * "Open link…" (Ctrl+L): paste a YouTube (or other site) link, see what it is, download the
 * audio and open it. The video's chapters or description tracklist become markers; its
 * title, channel, year and thumbnail fill the album.
 */
import { useEffect, useRef, useState } from 'react';
import type { LinkInfo, ToolInfo } from '../../../shared/api';
import { formatTime } from '../../../core/time';
import { ToolConsent } from './ToolConsent';

const api = window.api;

type Step =
  | { kind: 'url' }
  | { kind: 'tool'; tool: ToolInfo; then: 'probe' | 'retry' }
  | { kind: 'checking' }
  | { kind: 'info'; info: LinkInfo }
  | { kind: 'downloading'; info: LinkInfo; fraction: number | null };

interface Props {
  initialUrl?: string;
  /** Open the downloaded file with the app's usual open flow; resolves false if it failed. */
  /** Open the downloaded audio: as an album when details or chapters are taken from the link. */
  openFile: (path: string, asAlbum: boolean) => Promise<boolean>;
  onDone: (message: string) => void;
  onClose: () => void;
}

export function LinkDialog({ initialUrl = '', openFile, onDone, onClose }: Props) {
  const [url, setUrl] = useState(initialUrl);
  const [step, setStep] = useState<Step>({ kind: 'url' });
  const [error, setError] = useState<{ text: string; outdated: boolean } | null>(null);
  const [useDetails, setUseDetails] = useState(true);
  const [useMarkers, setUseMarkers] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  const busy = step.kind === 'checking' || step.kind === 'downloading';

  useEffect(() => api.onLinkProgress((f) => setStep((s) => (s.kind === 'downloading' ? { ...s, fraction: f } : s))), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (busy) void api.cancelDownload();
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const needTool = async (then: 'probe' | 'retry') => {
    const { info } = await api.toolStatus();
    setStep({ kind: 'tool', tool: info['yt-dlp'], then });
  };

  const check = async () => {
    setError(null);
    setStep({ kind: 'checking' });
    const r = await api.linkProbe(url);
    if (r.ok) return setStep({ kind: 'info', info: r.info });
    if (r.needsTool) return needTool('probe');
    setError({ text: r.error, outdated: !!r.maybeOutdated });
    setStep({ kind: 'url' });
  };

  const fetchAndOpen = async (info: LinkInfo) => {
    setError(null);
    setStep({ kind: 'downloading', info, fraction: null });
    const d = await api.linkDownload(info.url || url);
    if (!d.ok) {
      setError({ text: d.error, outdated: !!d.maybeOutdated });
      return setStep({ kind: 'info', info });
    }
    onClose(); // the open progress takes over
    if (!(await openFile(d.audio, useDetails || useMarkers))) return;
    const a = await api.linkApply(info, d.thumbnail, { details: useDetails, markers: useMarkers });
    onDone(a.ok && a.applied?.length ? `Opened "${info.title}" with ${a.applied.join(', ')} from the link.` : `Opened "${info.title}".`);
  };

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60" onMouseDown={() => !busy && onClose()}>
      <div className="w-[560px] max-w-[95vw] rounded-lg bg-raised p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()} data-testid="link-dialog">
        <div className="mb-3 text-base text-gray-100">Open a link</div>

        {step.kind === 'tool' ? (
          <ToolConsent
            tools={[step.tool]}
            intro="To open links from YouTube and other sites, Songerator needs:"
            onCancel={() => setStep({ kind: 'url' })}
            onDone={() => void check()}
          />
        ) : (
          <div className="space-y-3 text-sm">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && url.trim()) void check();
              }}
            >
              <input
                ref={input}
                autoFocus
                data-testid="link-url"
                value={url}
                disabled={busy}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="https://www.youtube.com/watch?v=…"
                className="min-w-0 flex-1 rounded bg-black/30 px-2 py-1.5 text-gray-100 outline-none ring-1 ring-white/10 focus:ring-accent-500"
              />
              <button
                type="submit"
                data-testid="link-check"
                disabled={busy || !url.trim()}
                className="rounded bg-white/10 px-3 hover:bg-white/15 disabled:opacity-40"
              >
                {step.kind === 'checking' ? 'Checking…' : 'Check'}
              </button>
            </form>

            {(step.kind === 'info' || step.kind === 'downloading') && (
              <div className="space-y-2 rounded bg-black/20 p-3" data-testid="link-info">
                <div className="text-gray-100">{step.info.title}</div>
                <div className="text-xs text-gray-400">
                  {[step.info.channel, step.info.year, step.info.durationSec ? formatTime(step.info.durationSec).replace(/\.\d+$/, '') : null, step.info.site]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                {step.info.isLive && <div className="text-amber-300">This is a live stream: it can be downloaded once it has ended.</div>}
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={useDetails} disabled={busy} onChange={(e) => setUseDetails(e.target.checked)} />
                  Use the title, channel{step.info.year ? ', year' : ''}
                  {step.info.thumbnail ? ' and thumbnail' : ''} for the album
                </label>
                {step.info.markers.length > 0 && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      data-testid="link-use-markers"
                      checked={useMarkers}
                      disabled={busy}
                      onChange={(e) => setUseMarkers(e.target.checked)}
                    />
                    Use the {step.info.markers.length} {step.info.markersFrom === 'chapters' ? "video's chapters" : 'timestamps in the description'} as tracks
                  </label>
                )}
                {step.kind === 'downloading' && (
                  <div className="h-1.5 overflow-hidden rounded bg-white/10">
                    <div
                      className={`h-full bg-accent-500 ${step.fraction === null ? 'w-1/3 animate-pulse' : ''}`}
                      style={step.fraction !== null ? { width: `${Math.round(step.fraction * 100)}%` } : undefined}
                    />
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="text-red-300" data-testid="link-error">
                {error.text}
                {error.outdated && (
                  <div className="mt-1 text-xs text-gray-400">
                    Sites change often; a newer yt-dlp may fix this.{' '}
                    <button className="text-accent-300 hover:underline" onClick={() => void needTool('retry')}>
                      Update yt-dlp
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-gray-500">Only download recordings you have the right to keep. Saved to Documents\Songerator\Downloads.</div>
              <div className="flex shrink-0 gap-2">
                <button
                  className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10"
                  onClick={() => {
                    if (busy) void api.cancelDownload();
                    else onClose();
                  }}
                >
                  Cancel
                </button>
                {(step.kind === 'info' || step.kind === 'downloading') && (
                  <button
                    data-testid="link-open"
                    disabled={busy || step.info.isLive}
                    className="rounded bg-accent-600 px-4 py-1.5 text-white hover:bg-accent-500 disabled:opacity-50"
                    onClick={() => step.kind === 'info' && void fetchAndOpen(step.info)}
                  >
                    {step.kind === 'downloading' ? 'Downloading…' : 'Download and open'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
