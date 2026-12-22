/**
 * The open project's separated songs, kept up to date while the worker runs, and the mixer
 * wired to the player: while it changes anything, separated songs play from their stems.
 */
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import type { Project, StemsStatus, StemsTrack } from '../../../shared/api';
import { defaultMixer, mixerIsNeutral, stemGains, type Mixer } from '../../../core/stems/types';
import type { Player } from './player';

const api = window.api;

export function useStems(project: Project | null, recordingId: string | null, player: Player, showError: (m: string) => void, showInfo: (m: string) => void) {
  const [loaded, setLoaded] = useState<{ path: string; tracks: StemsTrack[] } | null>(null);
  const [status, setStatus] = useState<StemsStatus | null>(null);
  const [mixer, setMixer] = useState<Mixer>(defaultMixer);

  // Stems files are named by track range, so a moved marker changes which songs have stems.
  const rangesKey = project?.markers.map((m) => m.sample).join(',') ?? '';
  const fetchStems = useEffectEvent(() => {
    const path = recordingId;
    if (path) void api.getStems().then((tracks) => setLoaded({ path, tracks }));
  });
  const [nonce, setNonce] = useState(0);
  useEffect(() => fetchStems(), [recordingId, rangesKey, nonce]);

  const onStatus = useEffectEvent((s: StemsStatus, refresh: boolean) => {
    setStatus(s.running ? s : null);
    if (s.error) showError(`Separation stopped: ${s.error}`);
    if (s.done) showInfo('The stems are ready: mute or solo instruments in the Stems panel.');
    if (refresh) fetchStems();
  });
  useEffect(() => {
    let lastFetch = 0;
    return api.onStemsStatus((s) => {
      // Finished songs become playable as they come in.
      const refresh = !s.running || Date.now() - lastFetch > 3000;
      if (refresh) lastFetch = Date.now();
      onStatus(s, refresh);
    });
  }, []);

  const tracks = useMemo(() => (loaded && loaded.path === recordingId ? loaded.tracks : []), [loaded, recordingId]);

  useEffect(() => {
    if (!project || !tracks.length || mixerIsNeutral(mixer)) return player.setStemRouting(null);
    const done = new Set(tracks.map((t) => t.trackId));
    const ms = project.markers;
    const total = project.source.totalSamples;
    const ranges = ms.map((m, i) => ({ id: m.id, start: m.sample, end: ms[i + 1]?.sample ?? total })).filter((r) => done.has(r.id));
    player.setStemRouting({
      sourceAt: (s) => {
        const r = ranges.find((x) => s >= x.start && s < x.end);
        return r ? { url: `sg-media://stems/${encodeURIComponent(r.id)}?r=${r.start}-${r.end}`, start: r.start, end: r.end } : null;
      },
      gains: stemGains(mixer),
    });
  }, [player, project, tracks, mixer]);

  return { stems: tracks, stemsStatus: status, mixer, setMixer, refreshStems: () => setNonce((n) => n + 1) };
}
