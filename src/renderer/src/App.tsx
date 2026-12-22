import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { AlbumInfo, EditResult, OpenProgress, SessionState } from '../../shared/api';
import { AlbumPanel } from './components/AlbumPanel';
import { ExportDialog } from './components/ExportDialog';
import { HelpOverlay } from './components/HelpOverlay';
import { LinkDialog } from './components/LinkDialog';
import { LyricLine } from './components/LyricLine';
import { CatalogueDialog } from './components/CatalogueDialog';
import { JamPanel } from './components/JamPanel';
import { StemsPanel } from './components/StemsPanel';
import { LyricsDialog } from './components/LyricsDialog';
import { NameAlbumDialog } from './components/NameAlbumDialog';
import { StartScreen } from './components/StartScreen';
import { IdentifyDialog } from './components/IdentifyDialog';
import { guessTitle, wordsBetween } from '../../core/lyrics';
import { ResizeHandle } from './components/ResizeHandle';
import { usePanelSize } from './lib/usePanelSize';
import { MarkersDialog } from './components/MarkersDialog';
import { SuggestDialog } from './components/SuggestDialog';
import { Overview } from './components/Overview';
import { OpeningOverlay, ToastView } from './components/Overlays';
import { StatusBar } from './components/StatusBar';
import { SuggestionBar } from './components/SuggestionBar';
import { Toolbar } from './components/Toolbar';
import { TrackList, type TrackListHandle } from './components/TrackList';
import { Waveform } from './components/Waveform';
import { Player } from './lib/player';
import { buildPyramid, type Pyramid } from './lib/pyramid';
import { centerOn, clampView, fitView, zoomAt, type View } from './lib/view';
import { isTextField } from './lib/dom';
import { useShortcuts, type LiveState } from './lib/useShortcuts';
import { useToast } from './lib/useToast';
import { useJam } from './lib/useJam';
import { useStems } from './lib/useStems';
import { useTranscript } from './lib/useTranscript';

const api = window.api;
const IMAGE_RE = /\.(jpe?g|png|webp|gif|bmp|tiff?|heic|avif)$/i;

const WAVE_H = 260;
const ALBUM_W = 360;
const STEMS_H = 128;

export function App() {
  const player = useMemo(() => new Player(), []);
  const [state, setState] = useState<SessionState | null>(null);
  const [pyramid, setPyramid] = useState<Pyramid | null>(null);
  const [viewport, setViewRaw] = useState<View>({ start: 0, spp: 1 });
  const [width, setWidth] = useState(0);
  const [selectedRaw, setSelectedId] = useState<string | null>(null);
  const [progress, setProgress] = useState<OpenProgress | null>(null);
  const [opening, setOpening] = useState(false);
  const [help, setHelp] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [markersOpen, setMarkersOpen] = useState(false);
  /** "Open link…" dialog, with a link to start from (e.g. pasted). */
  const [linkOpen, setLinkOpen] = useState<{ url: string } | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [stemsOpen, setStemsOpen] = useState(false);
  const [catalogueOpen, setCatalogueOpen] = useState(false);
  /** Make an album: naming it, for the open recording (path null) or one to open. */
  const [naming, setNaming] = useState<{ path: string | null } | null>(null);
  /** The track being identified (milestone 15). */
  const [identifying, setIdentifying] = useState<string | null>(null);
  /** Which workspace an album shows; a recording opened to listen to always shows Listen. */
  const [albumView, setAlbumView] = useState<'listen' | 'album'>('album');
  /** Sample of the selected split suggestion (suggestions have no id). */
  const [selSugRaw, setSelSug] = useState<number | null>(null);
  const modal = exporting || suggesting || markersOpen || !!linkOpen || lyricsOpen || catalogueOpen || !!naming || !!identifying;
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const trackList = useRef<TrackListHandle>(null);
  /** The sample under the mouse on the waveform (Shift+M splits there). */
  const pointer = useRef<number | null>(null);
  // Panel sizes, set by dragging their edges and remembered (milestone 14).
  const wavePanel = usePanelSize('waveform', WAVE_H, 120, 640);
  const albumPanel = usePanelSize('album', ALBUM_W, 280, 640);
  const stemsPanel = usePanelSize('stems', STEMS_H, 96, 420);
  const needsFit = useRef(false);

  const view: 'listen' | 'album' = state?.isAlbum ? albumView : 'listen';
  const listening = view === 'listen';
  const total = state?.project.source.totalSamples ?? 0;
  const sr = state?.project.source.sampleRate ?? 48000;
  // A selection whose marker or suggestion is gone (undo, delete) counts as none.
  const selectedId = selectedRaw && state?.project.markers.some((m) => m.id === selectedRaw) ? selectedRaw : null;
  const selSug = selSugRaw !== null && state?.project.suggestions.some((x) => x.sample === selSugRaw) ? selSugRaw : null;

  const setView = useCallback((v: View) => setViewRaw(clampView(v, total, width)), [total, width]);

  // Latest values for the global key handler.
  const live = useRef<LiveState>({ state, view: viewport, width, selectedId, selSug, total, sr, modal, listening });
  useLayoutEffect(() => {
    live.current = { state, view: viewport, width, selectedId, selSug, total, sr, modal, listening };
  });

  useEffect(() => player.onChange(rerender), [player]);

  const { toast, showError, showInfo } = useToast();
  useEffect(() => api.onAiActivity(showInfo), [showInfo]);

  const { transcript, tStatus } = useTranscript(state?.fingerprint ?? null, showError, showInfo);
  const { jam, jamStatus, setJam } = useJam(state?.fingerprint ?? null, showError, showInfo);
  const { stems, stemsStatus, mixer, setMixer, refreshStems } = useStems(state?.project ?? null, state?.fingerprint ?? null, player, showError, showInfo);

  const run = useCallback(
    async <T extends EditResult>(p: Promise<T>): Promise<T> => {
      const r = await p;
      if (!r.ok) {
        if (!r.cancelled) showError(r.error);
      } else setState(r.state);
      return r;
    },
    [showError],
  );

  // ---- opening ------------------------------------------------------------------------

  const afterOpen = useCallback(async () => {
    const [s, peaks, url] = await Promise.all([api.getState(), api.getPeaks(), api.getMediaUrl()]);
    if (!s || !peaks) return;
    setState(s);
    setSelectedId(null);
    player.load(url, peaks.sampleRate, peaks.totalSamples);
    needsFit.current = true;
    setPyramid(buildPyramid(peaks));
  }, [player]);

  const openPath = useCallback(
    async (path: string, opts: { asAlbum?: Partial<AlbumInfo> } = {}): Promise<boolean> => {
      setOpening(true);
      setProgress({ phase: 'probe' });
      try {
        const r = await api.open(path, opts);
        if (!r.ok) {
          if (!r.cancelled) showError(r.error);
        } else {
          setAlbumView('album');
          await afterOpen();
        }
        return r.ok;
      } finally {
        setOpening(false);
        setProgress(null);
      }
    },
    [afterOpen, showError],
  );

  // Hook for end-to-end tests (no native file dialog needed).
  useEffect(() => {
    (window as unknown as { __sgTest?: unknown }).__sgTest = { open: openPath, player };
  }, [openPath, player]);

  /** Listen: open a recording (an album file opens as an album). */
  const pickAndOpen = useCallback(
    async (kind: 'recording' | 'album' | 'any' = 'any') => {
      const path = await api.pickFile(kind);
      if (path) await openPath(path);
    },
    [openPath],
  );

  /** Make an album: of the open recording, or of one picked now; it is named first. */
  const startAlbum = useCallback(async (fromOpen: boolean) => {
    if (fromOpen) return setNaming({ path: null });
    const path = await api.pickFile('recording');
    if (path) setNaming({ path });
  }, []);

  const makeAlbum = useCallback(
    async (fields: Partial<AlbumInfo>) => {
      const target = naming;
      setNaming(null);
      if (!target) return;
      if (target.path) await openPath(target.path, { asAlbum: fields });
      else {
        const r = await run(api.makeAlbum(fields));
        if (r.ok) {
          setAlbumView('album');
          showInfo('Album made. Split it into songs, then save it with Ctrl+S.');
        }
      }
    },
    [naming, openPath, run, showInfo],
  );

  const goHome = useCallback(async () => {
    player.pause();
    if (await api.close()) {
      setState(null);
      setPyramid(null);
      player.load(null, 48000, 0);
    }
  }, [player]);

  useEffect(() => api.onOpenFile((path) => void openPath(path)), [openPath]);

  useEffect(() => {
    if (needsFit.current && pyramid && width > 0) {
      needsFit.current = false;
      setViewRaw(fitView(pyramid.totalSamples, width));
    }
  }, [pyramid, width]);

  useEffect(() => {
    const offState = api.onState((s) => {
      setState(s);
      if (!s) setPyramid(null);
    });
    const offProgress = api.onProgress(setProgress);
    return () => {
      offState();
      offProgress();
    };
  }, []);

  // ---- actions ------------------------------------------------------------------------

  const addMarker = useCallback(
    async (sample?: number) => {
      const r = await run(api.addMarker(sample ?? player.position));
      if (r.ok && r.markerId) setSelectedId(r.markerId);
    },
    [player, run],
  );

  const zoom = useCallback(
    (factor: number) => {
      const { view: v, width: w, total: t } = live.current;
      const pos = player.position;
      const px = (pos - v.start) / v.spp;
      const anchorX = px >= 0 && px <= w ? px : w / 2;
      const anchor = px >= 0 && px <= w ? pos : v.start + (w / 2) * v.spp;
      setView(zoomAt(v, factor, anchor, anchorX, t, w));
    },
    [player, setView],
  );

  const reveal = useCallback(
    (sample: number) => {
      player.seek(sample);
      const { view: v, width: w, total: t } = live.current;
      const x = (sample - v.start) / v.spp;
      if (x < w * 0.05 || x > w * 0.95) setView(centerOn(v, sample, t, w));
    },
    [player, setView],
  );

  const selectSuggestion = useCallback(
    (sample: number | null, seek = true) => {
      setSelSug(sample);
      if (sample !== null) {
        setSelectedId(null);
        if (seek) reveal(sample);
      }
    },
    [reveal],
  );

  /** After accepting or rejecting, move on to the next suggestion so A/R can be pressed again. */
  const nextSuggestionAfter = useCallback(
    (s: SessionState, sample: number) => {
      const list = s.project.suggestions;
      const next = list.find((x) => x.sample > sample) ?? list[list.length - 1];
      selectSuggestion(next ? next.sample : null);
    },
    [selectSuggestion],
  );

  const acceptSuggestion = useCallback(
    async (sample: number, at?: number) => {
      const r = await run(api.acceptSuggestion(sample, at));
      if (!r.ok) return;
      if (at !== undefined && r.markerId) {
        setSelSug(null);
        setSelectedId(r.markerId);
      } else nextSuggestionAfter(r.state, sample);
    },
    [run, nextSuggestionAfter],
  );

  const rejectSuggestion = useCallback(
    async (sample: number) => {
      const r = await run(api.rejectSuggestion(sample));
      if (r.ok) nextSuggestionAfter(r.state, sample);
    },
    [run, nextSuggestionAfter],
  );

  const selectMarker = useCallback(
    (id: string, seek = true) => {
      setSelectedId(id);
      setSelSug(null);
      const m = live.current.state?.project.markers.find((x) => x.id === id);
      if (m && seek) {
        player.seek(m.sample);
        const { view: v, width: w, total: t } = live.current;
        const x = (m.sample - v.start) / v.spp;
        if (x < 0 || x > w) setView(centerOn(v, m.sample, t, w));
      }
    },
    [player, setView],
  );

  const commands = useCallback(
    (c: string) => {
      if (live.current.modal) return;
      if (c === 'open') void pickAndOpen('any');
      if (c === 'openAlbum') void pickAndOpen('album');
      if (c === 'openLink') {
        player.pause();
        setLinkOpen({ url: '' });
      }
      if (!live.current.state) return;
      if (c === 'home') void goHome();
      if ((c === 'save' || c === 'saveAs') && !live.current.state.isAlbum) {
        showInfo('You are listening: there is nothing to save. To split and name the songs, choose Make an album.');
        return;
      }
      if (c === 'save') void run(api.save());
      if (c === 'saveAs') void run(api.saveAs());
      if (c === 'undo') void run(api.undo());
      if (c === 'redo') void run(api.redo());
      if (live.current.modal) return;
      if (c === 'export') {
        player.pause();
        setExporting(true);
      }
      if (c === 'suggest') setSuggesting(true);
      if (c === 'markers') setMarkersOpen(true);
      if (c === 'lyrics') setLyricsOpen(true);
      // Chords (always shown in Listen) and instruments are part of listening.
      if (c === 'jam') setAlbumView('listen');
      // "This is 1": the beat at the playhead starts a bar (milestone 16).
      if (c === 'downbeat' && live.current.listening) {
        const t = player.position / live.current.sr;
        void api.setJamDownbeat(t, t).then((j) => {
          if (!j) return showInfo('Find the chords of this song first; then press 1 on the first beat of a bar.');
          setJam(j);
          showInfo('Bars now start on that beat. Press 1 again on another beat to move them.');
        });
      }
      if (c === 'stems') {
        if (live.current.listening) setStemsOpen((o) => !o);
        else {
          setAlbumView('listen');
          setStemsOpen(true);
        }
      }
      if (live.current.listening && ['export', 'suggest', 'markers', 'catalogue'].includes(c)) return;
      if (c === 'catalogue') setCatalogueOpen(true);
    },
    [pickAndOpen, run, player, goHome, showInfo, setJam],
  );

  useEffect(() => api.onCommand(commands), [commands]);

  // ---- keyboard (spec §10, NFR-10) ---------------------------------------------------

  useShortcuts({
    live,
    player,
    trackList,
    pointer,
    commands,
    addMarker,
    selectMarker,
    selectSuggestion,
    acceptSuggestion,
    rejectSuggestion,
    zoom,
    run,
    setView,
    showInfo,
    setHelp,
    setSelectedId,
    setSelSug,
  });

  // Pasting a web link anywhere outside a text field opens it.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (live.current.modal || isTextField(e.target)) return;
      const text = e.clipboardData?.getData('text/plain').trim() ?? '';
      if (!/^https?:\/\/\S+$/i.test(text)) return;
      e.preventDefault();
      player.pause();
      setLinkOpen({ url: text });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [player]);

  // ---- drag and drop -----------------------------------------------------------------

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (!file) return;
    const path = api.pathForFile(file);
    // An image dropped anywhere on an open project becomes the cover art.
    if (IMAGE_RE.test(path) && live.current.state) void run(api.setCover(path));
    else void openPath(path);
  };

  // ---- render ------------------------------------------------------------------------

  const project = state?.project;
  const separated = useMemo(() => new Set(stems.map((x) => x.trackId)), [stems]);
  // The track being identified, its number, and what its lyrics suggest.
  const identified = useMemo(() => {
    if (!identifying || !project) return null;
    const i = project.markers.findIndex((m) => m.id === identifying);
    if (i < 0) return null;
    const marker = project.markers[i]!;
    const number = marker.excluded ? null : project.markers.slice(0, i + 1).filter((m) => !m.excluded).length;
    const start = marker.sample / sr;
    const end = (project.markers[i + 1]?.sample ?? project.source.totalSamples) / sr;
    return { marker, number, hint: transcript ? guessTitle(wordsBetween(transcript, start, end)) : null };
  }, [identifying, project, sr, transcript]);
  const waveform = (readOnly: boolean) =>
    project &&
    pyramid && (
      <>
        <div className="h-12 shrink-0 border-b border-line">
          <Overview
            pyramid={pyramid}
            markers={project.markers}
            suggestions={readOnly ? [] : project.suggestions}
            view={viewport}
            mainWidth={width}
            player={player}
            onView={setView}
          />
        </div>
        {!readOnly && project.suggestions.length > 0 && (
          <SuggestionBar
            suggestions={project.suggestions}
            selected={selSug}
            onAcceptAll={() => void run(api.acceptAllSuggestions()).then((r) => r.ok && showInfo('All suggestions accepted.'))}
            onClear={() => void run(api.clearSuggestions())}
          />
        )}
        <div className="relative shrink-0" style={{ height: wavePanel.size }} data-testid="waveform-panel">
          <Waveform
            pyramid={pyramid}
            markers={project.markers}
            selectedId={readOnly ? null : selectedId}
            suggestions={readOnly ? [] : project.suggestions}
            selectedSuggestion={readOnly ? null : selSug}
            view={viewport}
            player={player}
            readOnly={readOnly}
            onPointer={(s) => (pointer.current = s)}
            onView={setView}
            onWidth={setWidth}
            onSelect={(id) => {
              setSelectedId(id);
              if (id) setSelSug(null);
            }}
            onMoveMarker={async (id, sample) => void (await run(api.moveMarker(id, sample)))}
            onSelectSuggestion={(x) => selectSuggestion(x, false)}
            onAcceptSuggestion={(x, at) => acceptSuggestion(x, at)}
            getSamples={(s, c) => api.getSamples(s, c)}
          />
          {transcript && <LyricLine transcript={transcript} player={player} sampleRate={sr} />}
        </div>
        <ResizeHandle panel={wavePanel} edge="bottom" initial={WAVE_H} label="Waveform height" testId="resize-waveform" />
      </>
    );

  return (
    <div className="flex h-full flex-col" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <Toolbar
        project={project}
        state={state}
        view={view}
        player={player}
        sampleRate={sr}
        commands={commands}
        onOpen={() => void pickAndOpen('any')}
        onHome={() => void goHome()}
        onView={setAlbumView}
        onMakeAlbum={() => void startAlbum(true)}
        onAddMarker={() => void addMarker()}
        onToggleSnap={() => project && void run(api.setSettings({ snapToZeroCrossing: !project.settings.snapToZeroCrossing }))}
        onZoom={zoom}
        onFit={() => setView(fitView(total, width))}
        onHelp={() => setHelp(true)}
      />
      {project && pyramid ? (
        listening ? (
          <div className="flex min-h-0 flex-1 flex-col" data-testid="listen-view">
            {waveform(true)}
            <div className="min-h-[200px] flex-1 border-b border-line">
              <JamPanel
                project={project}
                player={player}
                jam={jam}
                status={jamStatus}
                separated={separated}
                onDownbeat={() => commands('downbeat')}
                onError={showError}
                onInfo={showInfo}
              />
            </div>
            {(stemsOpen || stems.length > 0) && (
              <>
                <ResizeHandle panel={stemsPanel} edge="top" initial={STEMS_H} label="Instruments panel height" testId="resize-stems" />
                <div className="shrink-0" style={{ height: stemsPanel.size }}>
                  <StemsPanel
                    project={project}
                    player={player}
                    stems={stems}
                    status={stemsStatus}
                    mixer={mixer}
                    onMixer={setMixer}
                    onChanged={refreshStems}
                    onError={showError}
                    onInfo={showInfo}
                  />
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col" data-testid="album-view">
            {waveform(false)}
            <div className="flex min-h-[160px] flex-1 bg-panel">
              <div className="min-w-0 flex-1">
                <TrackList
                  ref={trackList}
                  project={project}
                  selectedId={selectedId}
                  onSelect={(id) => selectMarker(id)}
                  onUpdate={(id, f) => void run(api.updateMarker(id, f))}
                  transcript={transcript}
                  onLookUp={(line) => void api.lookUpLyrics(line)}
                  onIdentify={(id) => {
                    selectMarker(id);
                    setIdentifying(id);
                  }}
                />
              </div>
              <ResizeHandle panel={albumPanel} edge="left" initial={ALBUM_W} label="Album panel width" testId="resize-album" />
              <div className="shrink-0 bg-surface" style={{ width: albumPanel.size }} data-testid="album-panel-box">
                <AlbumPanel project={project} run={run} />
              </div>
            </div>
          </div>
        )
      ) : (
        <StartScreen
          onListen={() => void pickAndOpen('recording')}
          onMakeAlbum={() => void startAlbum(false)}
          onOpenAlbum={() => void pickAndOpen('album')}
          onOpenLink={() => commands('openLink')}
          openPath={(p) => void openPath(p)}
          onRecover={(file) =>
            void (async () => {
              setOpening(true);
              try {
                const r = await api.recover(file);
                if (!r.ok) showError(r.error);
                else {
                  setAlbumView('album');
                  await afterOpen();
                  showInfo('Recovered. Save it to keep it (Ctrl+S).');
                }
              } finally {
                setOpening(false);
              }
            })()
          }
        />
      )}

      <StatusBar
        state={state}
        transcribing={tStatus?.running ? tStatus.fraction : null}
        onAiMode={(aiMarkerMode) => void run(api.setSettings({ aiMarkerMode }))}
      />

      {opening && progress && <OpeningOverlay progress={progress} />}
      {toast && <ToastView toast={toast} />}

      {help && <HelpOverlay onClose={() => setHelp(false)} />}
      {naming && project !== undefined && naming.path === null && (
        <NameAlbumDialog initial={project.album} onMake={(f) => void makeAlbum(f)} onCancel={() => setNaming(null)} />
      )}
      {naming && naming.path !== null && <NameAlbumDialog initial={{}} onMake={(f) => void makeAlbum(f)} onCancel={() => setNaming(null)} />}
      {identifying && project && identified && (
        <IdentifyDialog
          marker={identified.marker}
          trackNumber={identified.number}
          albumArtist={project.album.albumArtist}
          lyricHint={identified.hint}
          run={run}
          onClose={() => setIdentifying(null)}
          onDone={(m) => {
            setIdentifying(null);
            showInfo(m);
          }}
        />
      )}
      {exporting && project && <ExportDialog sampleRate={sr} onClose={() => setExporting(false)} />}
      {suggesting && project && (
        <SuggestDialog
          settings={project.settings}
          sampleRate={sr}
          onClose={() => setSuggesting(false)}
          onError={showError}
          onApplied={(st) => {
            setSuggesting(false);
            setState(st);
            const first = st.project.suggestions[0];
            if (first) selectSuggestion(first.sample);
            showInfo(`${st.project.suggestions.length} suggestions. Press A to accept, R to reject, Tab for the next one.`);
          }}
        />
      )}
      {lyricsOpen && project && (
        <LyricsDialog
          albumArtist={project.album.albumArtist}
          transcript={transcript}
          durationSec={project.source.totalSamples / project.source.sampleRate}
          running={!!tStatus?.running}
          onStarted={() => {
            setLyricsOpen(false);
            showInfo('Transcribing in the background. Progress is in the status bar.');
          }}
          onTitles={(n) => {
            setLyricsOpen(false);
            showInfo(n ? `Titled ${n} track${n === 1 ? '' : 's'} from their lyrics. Ctrl+Z undoes it.` : 'No titles changed.');
          }}
          onClose={() => setLyricsOpen(false)}
          onError={showError}
        />
      )}
      {catalogueOpen && project && (
        <CatalogueDialog
          project={project}
          selectedId={selectedId}
          onClose={() => setCatalogueOpen(false)}
          onError={showError}
          onDone={(m) => {
            setCatalogueOpen(false);
            showInfo(m);
          }}
        />
      )}
      {linkOpen && (
        <LinkDialog
          initialUrl={linkOpen.url}
          openFile={(path, asAlbum) => openPath(path, asAlbum ? { asAlbum: {} } : {})}
          onClose={() => setLinkOpen(null)}
          onDone={showInfo}
        />
      )}
      {markersOpen && project && (
        <MarkersDialog
          project={project}
          onClose={() => setMarkersOpen(false)}
          onError={showError}
          onDone={(msg) => {
            setMarkersOpen(false);
            showInfo(msg);
            void api.getState().then(setState);
          }}
        />
      )}
    </div>
  );
}
