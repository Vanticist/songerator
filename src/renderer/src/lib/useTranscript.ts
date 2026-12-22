/** The open project's transcript, kept up to date while whisper.cpp runs in the background. */
import { useEffect, useEffectEvent, useState } from 'react';
import type { TranscribeStatus, Transcript } from '../../../shared/api';

const api = window.api;

export function useTranscript(recordingId: string | null, showError: (m: string) => void, showInfo: (m: string) => void) {
  // Tagged with the project it belongs to, so switching projects never shows the old one.
  const [loaded, setLoaded] = useState<{ path: string; transcript: Transcript | null } | null>(null);
  const [tStatus, setTStatus] = useState<TranscribeStatus | null>(null);

  const fetchTranscript = useEffectEvent(() => {
    const path = recordingId;
    if (path) void api.getTranscript().then((transcript) => setLoaded({ path, transcript }));
  });

  useEffect(() => fetchTranscript(), [recordingId]);

  const onStatus = useEffectEvent((s: TranscribeStatus, refresh: boolean) => {
    setTStatus(s.running ? s : null);
    if (s.error) showError(`Transcript stopped: ${s.error}`);
    if (s.done) showInfo('Transcript ready: see the Lyrics column, or open Lyrics… to identify the songs.');
    if (refresh) fetchTranscript();
  });

  useEffect(() => {
    let lastFetch = 0;
    return api.onTranscribeStatus((s) => {
      // Show the words as they come in: at most every 5 s while running, and at the end.
      const refresh = !s.running || Date.now() - lastFetch > 5000;
      if (refresh) lastFetch = Date.now();
      onStatus(s, refresh);
    });
  }, []);

  return { transcript: loaded && loaded.path === recordingId ? loaded.transcript : null, tStatus };
}
