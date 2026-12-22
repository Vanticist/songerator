/**
 * "Lyrics…" (Ctrl+Shift+L): make a transcript of the recording with whisper.cpp (locally),
 * then use it: the lyrics column in the track list, look-ups, and titles from the chorus.
 */
import { useEffect, useState } from 'react';
import type { IdentifyRow, ToolInfo, Transcript } from '../../../shared/api';
import { IdentifyResults } from './IdentifyResults';
import { formatTime } from '../../../core/time';
import { ToolConsent } from './ToolConsent';

const api = window.api;

const LANGUAGES: [string, string][] = [
  ['auto', 'Detect automatically'],
  ['en', 'English'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['he', 'Hebrew'],
  ['ru', 'Russian'],
  ['pl', 'Polish'],
  ['sv', 'Swedish'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['zh', 'Chinese'],
];

interface Props {
  albumArtist: string;
  transcript: Transcript | null;
  durationSec: number;
  running: boolean;
  onStarted: () => void;
  onTitles: (filled: number) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function LyricsDialog({ albumArtist, transcript, durationSec, running, onStarted, onTitles, onClose, onError }: Props) {
  const [model, setModel] = useState<'base' | 'small'>(transcript?.model.includes('small') ? 'small' : 'base');
  const [language, setLanguage] = useState(transcript?.language ?? 'auto');
  const [consent, setConsent] = useState<ToolInfo[] | null>(null);
  const [searching, setSearching] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<{ rows: IdentifyRow[]; mainArtist: string | null } | null>(null);
  useEffect(() => api.onIdentifyProgress(setSearching), []);

  const identify = async () => {
    setSearching({ done: 0, total: 0 });
    const r = await api.identifySongs();
    setSearching(null);
    if (r.ok) setResults(r);
    else if (r.error !== 'Cancelled') onError(r.error);
  };
  const complete = !!transcript && transcript.doneSec >= transcript.totalSec - 0.01;
  const sameSettings = !!transcript && transcript.model === `ggml-${model}.bin` && transcript.language === language;
  const words = transcript?.segments.filter((s) => !s.nonSpeech).length ?? 0;
  // Rough CPU speed of whisper.cpp: base ≈ 15× real time, small ≈ 5× on a mid-range laptop.
  const estimateMin = Math.max(1, Math.round(durationSec / (model === 'small' ? 5 : 15) / 60));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !consent && !searching && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, consent, searching]);

  const start = async () => {
    const r = await api.transcribe({ model, language });
    if (r.ok) return onStarted();
    if (r.needsTools) {
      const { info } = await api.toolStatus();
      return setConsent(r.needsTools.map((id) => info[id]));
    }
    onError(r.error);
  };

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60" onMouseDown={onClose}>
      <div className="w-[520px] max-w-[95vw] rounded-lg bg-raised p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()} data-testid="lyrics-dialog">
        <div className="mb-1 text-base text-gray-100">Lyrics</div>
        <div className="mb-4 text-xs text-gray-500">
          Speech recognition (whisper.cpp) listens to the recording on this computer and writes down what is sung and said, to help recognise songs. The
          recording is never uploaded.
        </div>

        {results ? (
          <IdentifyResults
            rows={results.rows}
            albumArtist={albumArtist}
            mainArtist={results.mainArtist}
            onBack={() => setResults(null)}
            onApply={(titles, artist) =>
              void api.applySongTitles(titles, artist).then((r) => {
                if (r.ok) onTitles(titles.length);
                else onError(r.error);
              })
            }
          />
        ) : searching ? (
          <div className="space-y-3 text-sm" data-testid="identify-searching">
            <div className="text-gray-300">
              Looking up songs{searching.total ? `: track ${Math.min(searching.done + 1, searching.total)} of ${searching.total}` : '…'}
            </div>
            <div className="h-1.5 overflow-hidden rounded bg-white/10">
              <div className="h-full bg-accent-500 transition-all" style={{ width: `${searching.total ? (searching.done / searching.total) * 100 : 3}%` }} />
            </div>
            <div className="flex justify-end">
              <button className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10" onClick={() => void api.cancelIdentify()}>
                Stop
              </button>
            </div>
          </div>
        ) : consent ? (
          <ToolConsent tools={consent} intro="To make a transcript, Songerator needs:" onCancel={() => setConsent(null)} onDone={() => void start()} />
        ) : (
          <div className="space-y-3 text-sm">
            {transcript && (
              <div className="rounded bg-black/20 p-2.5 text-gray-300" data-testid="lyrics-status">
                {complete
                  ? 'Transcript ready'
                  : `Transcribed up to ${formatTime(transcript.doneSec).replace(/\.\d+$/, '')} of ${formatTime(transcript.totalSec).replace(/\.\d+$/, '')}`}
                : {words} lines of words ({transcript.model.replace(/^ggml-|\.bin$/g, '')}, {transcript.language}).
                {complete && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      data-testid="identify-start"
                      className="rounded-md bg-white/10 px-2.5 py-1 hover:bg-white/15"
                      title="Search lrclib.net for each track's repeated phrases and compare the lyrics with what was heard"
                      onClick={() => void identify()}
                    >
                      Guess songs from the lyrics
                    </button>
                    <button
                      data-testid="lyrics-titles"
                      className="rounded bg-white/10 px-2.5 py-1 hover:bg-white/15"
                      title="Fill tracks that have no title with the line sung most often (usually the chorus). One undo step."
                      onClick={() =>
                        void api.titlesFromLyrics().then((r) => {
                          if (r.ok) onTitles(r.filled ?? 0);
                          else onError(r.error);
                        })
                      }
                    >
                      Use the chorus as the title (offline)
                    </button>
                    <div className="w-full text-xs text-gray-500">
                      The surest way to name a song is its Identify button in the track list (search MusicBrainz by name). Guessing from the lyrics sends a few
                      repeated phrases from each track{albumArtist.trim() ? ` and “${albumArtist.trim()}”` : ''} to lrclib.net, a free lyrics database. Nothing
                      else leaves the computer.
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <div className="mb-1 text-xs text-gray-400">Accuracy</div>
                <select value={model} onChange={(e) => setModel(e.target.value as 'base' | 'small')} className="w-full rounded bg-black/30 px-2 py-1.5">
                  <option value="base" className="bg-raised">
                    Fast (base model, 148 MB)
                  </option>
                  <option value="small" className="bg-raised">
                    Better (small model, 488 MB)
                  </option>
                </select>
              </label>
              <label className="block">
                <div className="mb-1 text-xs text-gray-400">Language</div>
                <select value={language} onChange={(e) => setLanguage(e.target.value)} className="w-full rounded bg-black/30 px-2 py-1.5">
                  {LANGUAGES.map(([code, name]) => (
                    <option key={code} value={code} className="bg-raised">
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="text-xs text-gray-500">
              Takes roughly {estimateMin} minute{estimateMin === 1 ? '' : 's'} for this recording and runs in the background; you can keep working. Sung words
              are harder than speech, so expect gaps and mistakes. {transcript && !complete ? 'Starting again continues where it stopped.' : ''}
            </div>
            <div className="flex justify-end gap-2">
              <button className="rounded bg-white/5 px-3 py-1.5 hover:bg-white/10" onClick={onClose}>
                Close
              </button>
              <button
                data-testid="lyrics-start"
                disabled={running || (complete && sameSettings)}
                title={complete && sameSettings ? 'Choose another accuracy or language to transcribe again' : undefined}
                className="rounded bg-accent-600 px-4 py-1.5 text-white hover:bg-accent-500 disabled:opacity-50"
                onClick={() => void start()}
              >
                {running ? 'Transcribing…' : complete ? 'Transcribe again' : transcript ? 'Continue' : 'Transcribe'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
