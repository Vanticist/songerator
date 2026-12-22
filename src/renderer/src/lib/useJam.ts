/** The open project's Jam analysis, kept up to date while the worker runs. */
import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import type { JamAnalysis, JamStatus } from '../../../shared/api';

const api = window.api;

export function useJam(recordingId: string | null, showError: (m: string) => void, showInfo: (m: string) => void) {
  // Tagged with its recording (fingerprint), so switching recordings never shows the old one.
  const [loaded, setLoaded] = useState<{ path: string; jam: JamAnalysis | null } | null>(null);
  const [status, setStatus] = useState<JamStatus | null>(null);

  const fetchJam = useEffectEvent(() => {
    const path = recordingId;
    if (path) void api.getJam().then((jam) => setLoaded({ path, jam }));
  });

  useEffect(() => fetchJam(), [recordingId]);

  const onStatus = useEffectEvent((s: JamStatus, refresh: boolean) => {
    setStatus(s.running ? s : null);
    if (s.error) showError(`Chords stopped: ${s.error}`);
    if (s.done) showInfo('Chords and beats are ready.');
    if (refresh) fetchJam();
  });

  useEffect(() => {
    let lastFetch = 0;
    let lastFraction = -1;
    return api.onJamStatus((s) => {
      // Show finished songs as they come in, and everything at the end.
      const refresh = !s.running || (s.fraction !== lastFraction && Date.now() - lastFetch > 2000);
      lastFraction = s.fraction;
      if (refresh) lastFetch = Date.now();
      onStatus(s, refresh);
    });
  }, []);

  /** Show an analysis the main process just changed (e.g. after "this is 1"). */
  const setJam = useCallback(
    (jam: JamAnalysis | null) => {
      if (recordingId) setLoaded({ path: recordingId, jam });
    },
    [recordingId],
  );

  return { jam: loaded && loaded.path === recordingId ? loaded.jam : null, jamStatus: status, setJam };
}
