/**
 * Listen: chords to play along, in the style of Chordify. The chord now, large, with a count of
 * beats to the next one; below, a strip of beats that glides past a fixed "now" line, bars
 * marked, chord names where they change. Not the whole song as a grid: only what is coming.
 * Chords can be transposed, shown for a capo, simplified to major/minor, and spelled with sharps
 * or flats (the gear). The strip moves on the player's frame clock without re-rendering.
 */
import { Cpu, Minus, Plus, Settings2, Square, Music } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JamAnalysis, JamStatus, Project, ToolInfo } from '../../../shared/api';
import { chordName, type ChordStyle } from '../../../core/jam/chords';
import { buildGrid, mergePieces, type GridCell } from '../../../core/jam/grid';
import type { Player } from '../lib/player';
import { SongChooser } from './SongChooser';
import { ToolConsentDialog } from './ToolConsent';
import { ICON } from './ToolbarButton';

const api = window.api;
const STYLE_KEY = 'sg.jam.style';
/** Width of one beat on the strip, and where "now" sits on it. */
const CELL = 64;
const NOW_X = 2 * CELL;

function loadStyle(): Required<ChordStyle> {
  const def: Required<ChordStyle> = { transpose: 0, capo: 0, simple: false, spelling: 'native' };
  try {
    return { ...def, ...(JSON.parse(localStorage.getItem(STYLE_KEY) ?? '{}') as ChordStyle) };
  } catch {
    return def;
  }
}

interface Props {
  project: Project;
  player: Player;
  jam: JamAnalysis | null;
  status: JamStatus | null;
  /** Tracks (marker ids) separated into instruments: their chords come from those. */
  separated: ReadonlySet<string>;
  /** "This is 1" at the playhead (the 1 key). */
  onDownbeat: () => void;
  onError: (m: string) => void;
  onInfo: (m: string) => void;
}

/** Index of the track at `t` seconds. */
function trackAt(project: Project, t: number): number {
  const sr = project.source.sampleRate;
  let i = 0;
  project.markers.forEach((m, k) => {
    if (m.sample / sr <= t) i = k;
  });
  return i;
}

/** The cell at `t` (binary search), or -1 before the first. */
function cellAt(cells: GridCell[], t: number): number {
  let cell = -1;
  for (let lo = 0, hi = cells.length - 1; lo <= hi;) {
    const mid = (lo + hi) >> 1;
    if (cells[mid]!.time <= t) {
      cell = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return cell;
}

export function JamPanel({ project, player, jam, status, separated, onDownbeat, onError, onInfo }: Props) {
  const sr = project.source.sampleRate;
  const total = project.source.totalSamples / sr;
  const [style, setStyle] = useState(loadStyle);
  const [device, setDevice] = useState<'auto' | 'cpu'>('auto');
  const [consent, setConsent] = useState<ToolInfo[] | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pos, setPos] = useState({ track: 0, cell: -1 });
  const timeline = useMemo(() => mergePieces(jam), [jam]);
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => void api.getJamDevice().then(setDevice), []);
  useEffect(() => localStorage.setItem(STYLE_KEY, JSON.stringify(style)), [style]);

  const marker = project.markers[pos.track];
  const range = { start: (marker?.sample ?? 0) / sr, end: (project.markers[pos.track + 1]?.sample ?? project.source.totalSamples) / sr };
  const grid = useMemo(() => buildGrid(timeline, range.start, range.end), [timeline, range.start, range.end]);
  const cells = useMemo(() => grid.bars.flat(), [grid]);

  // Every frame: glide the strip so "now" sits under the line; re-render only when the beat
  // or the song changes.
  useEffect(() => {
    let last = '';
    return player.onFrame((p) => {
      const t = p / sr;
      const track = trackAt(project, t);
      let cell = cellAt(cells, t);
      const strip = stripRef.current;
      if (strip && cells.length) {
        const c = cells[Math.max(0, cell)]!;
        const len = Math.max(0.05, c.end - c.time);
        const x = (Math.max(0, cell) + (t - c.time) / len) * CELL;
        strip.style.transform = `translateX(${NOW_X - Math.min(x, cells.length * CELL)}px)`;
      }
      if (cell >= 0 && t >= cells[cell]!.end + 0.05) cell = -1;
      const key = `${track}:${cell}`;
      if (key !== last) {
        last = key;
        setPos({ track, cell });
      }
    });
  }, [player, project, sr, cells]);

  const name = (label: string) => chordName(label, style) || '—';
  const now = cells[pos.cell];
  const nextIndex = now ? cells.findIndex((c, i) => i > pos.cell && c.chord !== now.chord) : cells.findIndex((c) => c.chord !== 'N');
  const next = cells[nextIndex];
  const beatsToNext = now && next ? nextIndex - pos.cell : null;
  const analysed = jam?.pieces.some((p) => p.start < range.end && p.end > range.start);
  const piece = jam?.pieces.find((p) => p.start < range.end && p.end > range.start);
  const coverage = jam ? jam.pieces.reduce((n, p) => n + (p.end - p.start), 0) / total : 0;

  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const tracks = project.markers.map((m, i) => {
    const start = m.sample / sr;
    const end = (project.markers[i + 1]?.sample ?? project.source.totalSamples) / sr;
    const mine = (jam?.pieces ?? []).filter((p) => p.start >= start - 0.01 && p.end <= end + 0.01);
    const covered = mine.reduce((n, p) => n + (p.end - p.start), 0);
    // A separated song's chords are redone from its instruments (milestone 16).
    const fromMix = separated.has(m.id) && mine.some((p) => p.chordSource !== 'instruments');
    return {
      id: m.id,
      n: i + 1,
      title: m.title || 'Untitled',
      excluded: m.excluded,
      start,
      end,
      done: covered >= end - start - 0.05 && !fromMix,
      analysed: covered > 0,
    };
  });

  /** Analyse these tracks; only the work, not the songs already done, is repeated. */
  const analyse = async (ids: string[]) => {
    setPending(ids);
    const r = await api.analyseJam(ids);
    if (r.ok) {
      setChoosing(false);
      return onInfo(`Working out beats and chords for ${ids.length} song${ids.length === 1 ? '' : 's'} in the background.`);
    }
    if (r.needsTools) {
      const { info } = await api.toolStatus();
      setConsent(r.needsTools.map((id) => info[id]));
    } else onError(r.error);
  };

  const seek = (c: GridCell) => player.seek(Math.round(c.time * sr));
  const shiftLabel = (n: number) => (n > 0 ? `+${n}` : String(n));
  const chip = 'rounded-md bg-white/5 px-2 py-0.5 text-gray-300';
  const iconBtn = 'inline-flex h-6 w-6 items-center justify-center rounded-md text-gray-300 hover:bg-white/10 hover:text-white';

  return (
    <div data-testid="jam-panel" className="relative flex h-full min-h-0 flex-col bg-panel">
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 py-1.5 text-xs">
        <Music {...ICON} size={14} className="text-accent-400" />
        <span className="mr-1 font-medium text-gray-100">
          {pos.track + 1}. {marker?.title || 'Untitled'}
        </span>
        {grid.meter.beatsPerBar && (
          <span className={chip} title="Time signature (beats per bar)">
            {grid.meter.beatsPerBar}/4
          </span>
        )}
        {grid.meter.bpm && (
          <span className={chip} title="Tempo">
            {Math.round(grid.meter.bpm)} BPM
          </span>
        )}
        <span className="ml-auto flex items-center gap-0.5 text-gray-400" title="Transpose: play or sing in another key">
          Key
          <button aria-label="Transpose down" className={iconBtn} onClick={() => setStyle({ ...style, transpose: style.transpose - 1 })}>
            <Minus {...ICON} size={14} />
          </button>
          <span data-testid="jam-transpose" className="w-6 text-center text-gray-200 tabular-nums">
            {shiftLabel(style.transpose)}
          </span>
          <button aria-label="Transpose up" className={iconBtn} onClick={() => setStyle({ ...style, transpose: style.transpose + 1 })}>
            <Plus {...ICON} size={14} />
          </button>
        </span>
        {style.capo > 0 && <span className={chip}>Capo {style.capo}</span>}
        {analysed && (
          <button
            data-testid="jam-downbeat"
            className="rounded-md px-2 py-0.5 text-gray-300 hover:bg-white/10"
            title='Bars start in the wrong place? Press this (or the 1 key) on the real "one" of a bar, while it plays'
            onClick={onDownbeat}
          >
            This is 1{piece?.downbeatAnchor !== undefined && <span className="ml-1 text-accent-300">✓</span>}
          </button>
        )}
        <button
          aria-label="Chord settings"
          title="Capo, simple chords, sharps or flats, graphics card"
          aria-expanded={settingsOpen}
          className={`${iconBtn} ${settingsOpen ? 'bg-white/10 text-white' : ''}`}
          onClick={() => setSettingsOpen((o) => !o)}
        >
          <Settings2 {...ICON} size={15} />
        </button>
        {status?.running ? (
          <span className="flex items-center gap-2 text-gray-400">
            {status.stage} {Math.round(status.fraction * 100)}%
            <button aria-label="Stop" title="Stop finding chords" className={iconBtn} onClick={() => void api.cancelJam()}>
              <Square {...ICON} size={13} />
            </button>
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            {marker && !tracks[pos.track]?.done && (
              <button
                data-testid="jam-analyse"
                className="rounded-md bg-accent-500 px-2.5 py-0.5 font-medium text-white hover:bg-accent-400"
                onClick={() => void analyse([marker.id])}
                title={
                  tracks[pos.track]?.analysed
                    ? 'Find the chords again from the separated instruments, without vocals and drums'
                    : 'Find the chords and beats of the song under the playhead'
                }
              >
                {tracks[pos.track]?.analysed ? 'Chords from instruments' : 'Find chords'}
              </button>
            )}
            <button
              data-testid="jam-choose"
              className="rounded-md px-2 py-0.5 text-gray-300 hover:bg-white/10"
              onClick={() => setChoosing((c) => !c)}
              title="Choose which songs get chords: it takes a while, and talk or tuning between songs needs none"
            >
              Songs… {coverage > 0 && <span className="text-gray-500">{Math.round(coverage * 100)}%</span>}
            </button>
          </span>
        )}
      </div>

      {settingsOpen && (
        <div
          data-testid="jam-settings"
          className="absolute top-9 right-3 z-20 flex w-64 flex-col gap-2.5 rounded-lg border border-line bg-raised p-3 text-xs text-gray-300 shadow-xl"
        >
          <label className="flex items-center justify-between" title="Capo fret: chords are shown as the shapes to play">
            Capo
            <select className="rounded-md bg-white/5 px-1.5 py-0.5" value={style.capo} onChange={(e) => setStyle({ ...style, capo: Number(e.target.value) })}>
              {Array.from({ length: 10 }, (_, i) => (
                <option key={i} value={i} className="bg-surface">
                  {i || 'none'}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between" title="Show only major and minor chords">
            Simple chords (major and minor)
            <input type="checkbox" className="accent-accent-500" checked={style.simple} onChange={(e) => setStyle({ ...style, simple: e.target.checked })} />
          </label>
          <label className="flex items-center justify-between">
            Spelling
            <select
              className="rounded-md bg-white/5 px-1.5 py-0.5"
              value={style.spelling}
              onChange={(e) => setStyle({ ...style, spelling: e.target.value as ChordStyle['spelling'] & string })}
            >
              <option value="native" className="bg-surface">
                Usual
              </option>
              <option value="sharps" className="bg-surface">
                Sharps ♯
              </option>
              <option value="flats" className="bg-surface">
                Flats ♭
              </option>
            </select>
          </label>
          <label
            className="flex items-center justify-between gap-2"
            title="Graphics card: used when it is faster than the processor (tested once per computer)"
          >
            <Cpu {...ICON} size={14} className="shrink-0 text-gray-500" />
            <select
              className="min-w-0 flex-1 rounded-md bg-white/5 px-1.5 py-0.5"
              value={device}
              onChange={(e) => {
                const d = e.target.value as 'auto' | 'cpu';
                setDevice(d);
                void api.setJamDevice(d);
              }}
            >
              <option value="auto" className="bg-surface">
                Graphics card if faster
              </option>
              <option value="cpu" className="bg-surface">
                Processor only
              </option>
            </select>
          </label>
        </div>
      )}

      {!analysed ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-gray-400">
          {status?.running
            ? 'This song has not been analysed yet; it will appear here when it is done.'
            : 'Find the chords and beats to play along. It runs on this computer; nothing is uploaded.'}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Now and next. */}
          <div className="flex shrink-0 items-end gap-8 px-6 pt-4 pb-3">
            <div>
              <div className="text-[11px] tracking-wider text-gray-500 uppercase">Now</div>
              <div data-testid="jam-chord" className="text-6xl leading-none font-semibold text-white">
                {now ? name(now.chord) : '—'}
              </div>
            </div>
            <div className="pb-1">
              <div className="text-[11px] tracking-wider text-gray-500 uppercase">Next</div>
              <div className="flex items-baseline gap-2">
                <span data-testid="jam-next" className="text-3xl leading-none font-medium text-gray-300">
                  {next ? name(next.chord) : '—'}
                </span>
                {beatsToNext !== null && (
                  <span className="text-xs text-gray-500 tabular-nums">
                    in {beatsToNext} beat{beatsToNext === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            </div>
            {grid.meter.beatsPerBar && (
              <div className="mb-2 ml-auto flex items-center gap-2" data-testid="jam-beats" data-beat={now?.beat ?? 0} title="The beat in the bar">
                {Array.from({ length: grid.meter.beatsPerBar }, (_, i) => (
                  <span
                    key={i}
                    className={`rounded-full transition-colors ${i === 0 ? 'h-4 w-4' : 'h-3 w-3'} ${now?.beat === i + 1 ? (i === 0 ? 'bg-amber-400' : 'bg-accent-400') : 'bg-white/12'}`}
                  />
                ))}
              </div>
            )}
          </div>

          {/* The strip: beats glide left past the "now" line. */}
          <div
            className="relative min-h-[72px] flex-1 overflow-hidden border-t border-line bg-sunken/60"
            data-testid="jam-strip"
            // Only the transform positions the strip; a focused cell must not scroll it.
            onScroll={(e) => (e.currentTarget.scrollLeft = 0)}
          >
            <div className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-accent-400" style={{ left: NOW_X }} />
            <div ref={stripRef} className="absolute inset-y-0 left-0 flex will-change-transform">
              {cells.map((c, i) => {
                const current = i === pos.cell;
                const past = i < pos.cell;
                const bar = c.beat === 1;
                return (
                  <button
                    key={c.time}
                    onClick={() => seek(c)}
                    title={`Bar beat ${c.beat || '?'} · ${name(c.chord)}`}
                    aria-label={c.change ? name(c.chord) : `${name(c.chord)}, beat ${c.beat || '?'}`}
                    style={{ width: CELL }}
                    className={`relative flex h-full shrink-0 items-center border-l text-left ${bar ? 'border-white/30' : 'border-white/[0.06]'} ${current ? 'bg-accent-500/25' : 'hover:bg-white/5'} ${past ? 'opacity-35' : ''}`}
                  >
                    {c.change ? (
                      <span className={`px-2 text-xl font-semibold ${current ? 'text-white' : 'text-gray-100'}`}>{name(c.chord)}</span>
                    ) : (
                      <span className="mx-2 h-px flex-1 bg-white/15" />
                    )}
                    {bar && <span className="absolute top-1 left-1.5 text-[9px] text-gray-600">{c.beat}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {choosing && (
        <SongChooser
          testId="jam-chooser"
          title="Which songs should get chords?"
          hint="Analysing takes a while, and talk or tuning between songs needs no chords. Songs already done are kept."
          verb="Analyse"
          tracks={tracks}
          current={pos.track}
          onCancel={() => setChoosing(false)}
          onStart={(ids) => void analyse(ids)}
        />
      )}

      {consent && (
        <ToolConsentDialog
          title="Chords and beats"
          tools={consent}
          intro="To find chords and beats, Songerator needs these models (they run on this computer):"
          onCancel={() => setConsent(null)}
          onDone={() => {
            setConsent(null);
            void analyse(pending);
          }}
        />
      )}
    </div>
  );
}
