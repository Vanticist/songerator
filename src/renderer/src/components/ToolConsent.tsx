/**
 * Asks before downloading a helper tool (yt-dlp, whisper.cpp, a speech model) and shows the
 * download. Nothing is fetched until the user presses the button.
 */
import { useEffect, useState } from 'react';
import type { ToolId, ToolInfo } from '../../../shared/api';

const api = window.api;

export function formatBytes(n: number): string {
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} kB`;
}

interface Props {
  /** Tools to download, in order. */
  tools: ToolInfo[];
  /** e.g. "To open links, Songerator needs:" */
  intro: string;
  onDone: () => void;
  onCancel: () => void;
}

/**
 * ToolConsent in its own window-wide dialog, for panels too small to hold it (Jam, Stems):
 * inline there, the Download button was cut off below the panel's edge.
 */
export function ToolConsentDialog({ title, ...props }: Props & { title: string }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60">
      <div className="w-[520px] max-w-[95vw] rounded-lg bg-raised p-5 shadow-2xl" data-testid="tool-consent-dialog">
        <div className="mb-3 text-base text-gray-100">{title}</div>
        <ToolConsent {...props} />
      </div>
    </div>
  );
}

export function ToolConsent({ tools, intro, onDone, onCancel }: Props) {
  const [busy, setBusy] = useState<ToolId | null>(null);
  const [progress, setProgress] = useState<{ received: number; total: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const total = tools.reduce((n, t) => n + t.size, 0);

  useEffect(() => api.onToolProgress((p) => setProgress({ received: p.received, total: p.total })), []);

  const go = async () => {
    setError(null);
    for (const t of tools) {
      setBusy(t.id);
      setProgress(null);
      const r = await api.installTool(t.id);
      if (!r.ok) {
        setBusy(null);
        setError(r.error);
        return;
      }
    }
    setBusy(null);
    onDone();
  };

  return (
    <div className="space-y-3 text-sm" data-testid="tool-consent">
      <div className="text-gray-300">{intro}</div>
      <ul className="space-y-1.5">
        {tools.map((t) => (
          <li key={t.id} className="rounded bg-black/20 p-2">
            <div className="text-gray-100">
              {t.name} <span className="text-gray-500">· about {formatBytes(t.size)}</span>
            </div>
            <div className="text-xs text-gray-400">{t.purpose}</div>
            <div className="text-xs text-gray-500">From {t.source}</div>
            {busy === t.id && (
              <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-white/10">
                <div
                  className={`h-full bg-accent-500 ${progress?.total ? '' : 'w-1/3 animate-pulse'}`}
                  style={progress?.total ? { width: `${Math.round((progress.received / progress.total) * 100)}%` } : undefined}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="text-xs text-gray-500">
        Downloaded once, checked against a published checksum, and kept in the app's data folder. Nothing else is sent anywhere.
      </div>
      {error && <div className="text-red-300">{error}</div>}
      <div className="flex justify-end gap-2">
        <button
          className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10"
          onClick={() => {
            if (busy) void api.cancelDownload();
            else onCancel();
          }}
        >
          Cancel
        </button>
        <button
          data-testid="tool-download"
          disabled={!!busy}
          className="rounded bg-accent-600 px-4 py-1.5 text-white hover:bg-accent-500 disabled:opacity-50"
          onClick={() => void go()}
        >
          {busy ? 'Downloading…' : `Download (${formatBytes(total)})`}
        </button>
      </div>
    </div>
  );
}
