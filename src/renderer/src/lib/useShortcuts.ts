/**
 * Keyboard shortcuts (spec §10, NFR-10): one window-level handler. useEffectEvent lets it see
 * the latest state without re-registering on every render.
 */
import { useEffect, useEffectEvent, type RefObject } from 'react';
import type { EditResult, SessionState } from '../../../shared/api';
import type { TrackListHandle } from '../components/TrackList';
import { isTextField } from './dom';
import { jumpTarget } from './splits';
import type { Player } from './player';
import { fitView, type View } from './view';

const api = window.api;
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** Values the handler reads at key time. */
export interface LiveState {
  state: SessionState | null;
  view: View;
  width: number;
  selectedId: string | null;
  selSug: number | null;
  total: number;
  sr: number;
  modal: boolean;
  /** The Listen workspace: keys that edit the album do nothing. */
  listening: boolean;
}

/** Keys that edit markers or titles; in Listen they are ignored (milestone 13). */
const EDIT_KEYS = new Set(['m', 'M', 'Tab', 'a', 'A', 'r', 'R', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'p', 'P', 'Enter', 'x', 'X', 'S']);

export interface ShortcutContext {
  live: RefObject<LiveState>;
  player: Player;
  trackList: RefObject<TrackListHandle | null>;
  commands: (c: string) => void;
  /** Split at `sample` (the playhead when omitted). */
  addMarker: (sample?: number) => Promise<void>;
  /** The sample under the mouse on the waveform, or null when it is elsewhere. */
  pointer: RefObject<number | null>;
  selectMarker: (id: string) => void;
  selectSuggestion: (sample: number | null) => void;
  acceptSuggestion: (sample: number) => Promise<void>;
  rejectSuggestion: (sample: number) => Promise<void>;
  zoom: (factor: number) => void;
  run: <T extends EditResult>(p: Promise<T>) => Promise<T>;
  setView: (v: View) => void;
  showInfo: (msg: string) => void;
  setHelp: (v: boolean | ((h: boolean) => boolean)) => void;
  setSelectedId: (id: string | null) => void;
  setSelSug: (sample: number | null) => void;
}

export function useShortcuts(ctx: ShortcutContext): void {
  const onKey = useEffectEvent((e: KeyboardEvent) => handleKey(e, ctx));
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
}

function handleKey(e: KeyboardEvent, ctx: ShortcutContext): void {
  const {
    live,
    player,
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
    trackList,
    pointer,
  } = ctx;
  if (live.current.modal) return;
  // Ctrl+E / G / I work even while typing in a field: blur it first so the edit is committed.
  const ctrlOnly = (e.ctrlKey || e.metaKey) && !e.altKey;
  const dialogKey = ctrlOnly
    ? e.shiftKey
      ? { l: 'lyrics' }[e.key.toLowerCase()]
      : { e: 'export', g: 'suggest', i: 'markers', j: 'jam', k: 'catalogue', l: 'openLink', t: 'stems' }[e.key.toLowerCase()]
    : undefined;
  if (dialogKey) {
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (live.current.state || dialogKey === 'openLink') commands(dialogKey);
    return;
  }
  if (isTextField(e.target)) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key;
  if (live.current.listening && (EDIT_KEYS.has(key) || (ctrl && /^[zy]$/i.test(key)))) return;
  if (ctrl && (key === 'z' || key === 'Z') && !e.shiftKey) return void (e.preventDefault(), commands('undo'));
  if (ctrl && (key === 'y' || ((key === 'z' || key === 'Z') && e.shiftKey))) return void (e.preventDefault(), commands('redo'));
  if (ctrl || e.altKey) return;

  const { state: s, selectedId: sel, selSug: sug, sr: rate, total: t } = live.current;
  if (key === '?') return setHelp((h) => !h);
  if (key === 'Escape') return void (setHelp(false), setSelectedId(null), setSelSug(null));
  if (!s) return;
  const markers = s.project.markers;
  const selected = markers.find((m) => m.id === sel) ?? null;
  const segmentAtPlayhead = () => [...markers].reverse().find((m) => m.sample <= player.position) ?? markers[0]!;
  const suggestions = s.project.suggestions;
  // A / R act on the selected suggestion, or the one nearest the playhead.
  const targetSuggestion = () =>
    sug ?? [...suggestions].sort((a, b) => Math.abs(a.sample - player.position) - Math.abs(b.sample - player.position))[0]?.sample ?? null;
  let handled = true;

  switch (key) {
    case ' ':
      player.toggle();
      break;
    case 'm':
    case 'M':
      // Shift+M splits at the mouse, like a razor at the pointer in a video editor.
      if (e.shiftKey) {
        if (pointer.current === null) showInfo('Point at the waveform, then press Shift+M to split there.');
        else void addMarker(pointer.current);
      } else void addMarker();
      break;
    case 'ArrowUp':
    case 'ArrowDown': {
      // Jump to the previous / next split (edit point).
      const to = jumpTarget(markers, player.position, t, key === 'ArrowUp' ? -1 : 1, rate);
      if (to !== null) player.seek(to);
      break;
    }
    case 'Tab': {
      // Markers and suggestions in time order.
      const ref = selected?.sample ?? sug ?? player.position;
      const items = [...markers.map((m) => ({ sample: m.sample, id: m.id })), ...suggestions.map((x) => ({ sample: x.sample, id: null }))].sort(
        (a, b) => a.sample - b.sample,
      );
      const target = e.shiftKey ? [...items].reverse().find((m) => m.sample < ref) : items.find((m) => m.sample > ref);
      if (target?.id) selectMarker(target.id);
      else if (target) selectSuggestion(target.sample);
      break;
    }
    case 'a':
    case 'A': {
      if (e.shiftKey) {
        if (suggestions.length) void run(api.acceptAllSuggestions()).then((r) => r.ok && showInfo(`Accepted ${suggestions.length} suggestions.`));
        break;
      }
      const x = targetSuggestion();
      if (x !== null) void acceptSuggestion(x);
      break;
    }
    case 'r':
    case 'R': {
      const x = targetSuggestion();
      if (x !== null) void rejectSuggestion(x);
      break;
    }
    case 'ArrowLeft':
    case 'ArrowRight': {
      if (!selected || selected.sample === 0) break;
      const step = Math.round((e.shiftKey ? 0.001 : 0.01) * rate) * (key === 'ArrowLeft' ? -1 : 1);
      void run(api.nudgeMarker(selected.id, step));
      break;
    }
    case 'Backspace':
    case 'Delete':
      if (selected && selected.sample !== 0) void run(api.removeMarker(selected.id));
      break;
    case 'p':
    case 'P': {
      if (sug !== null && !selected) {
        player.previewBoundary(sug);
        break;
      }
      const target =
        selected ?? markers.filter((m) => m.sample > 0).sort((a, b) => Math.abs(a.sample - player.position) - Math.abs(b.sample - player.position))[0];
      if (target) player.previewBoundary(target.sample);
      break;
    }
    case 'Enter': {
      const target = selected ?? segmentAtPlayhead();
      setSelectedId(target.id);
      // Focus synchronously, so keys typed right after Enter land in the field.
      trackList.current?.rename(target.id);
      break;
    }
    case 'x':
    case 'X': {
      const target = selected ?? segmentAtPlayhead();
      void run(api.updateMarker(target.id, { excluded: !target.excluded }));
      break;
    }
    case '+':
    case '=':
      zoom(0.5);
      break;
    case '-':
    case '_':
      zoom(2);
      break;
    case '0':
      setView(fitView(t, live.current.width));
      break;
    case '1':
      // Listen: "this is 1", the beat at the playhead starts a bar.
      if (live.current.listening) commands('downbeat');
      else handled = false;
      break;
    case 'j':
    case 'J':
      player.seek(player.position - 5 * rate);
      break;
    case 'k':
    case 'K':
      player.pause();
      break;
    case 'l':
    case 'L':
      player.seek(player.position + 5 * rate);
      break;
    case 'Home':
      player.seek(0);
      break;
    case 'End':
      player.seek(t);
      break;
    case '[':
      player.rate = SPEEDS[Math.max(0, SPEEDS.indexOf(player.rate) - 1)] ?? 1;
      break;
    case ']':
      player.rate = SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(player.rate) + 1)] ?? 1;
      break;
    case 'S':
      if (e.shiftKey) void run(api.setSettings({ snapToZeroCrossing: !s.project.settings.snapToZeroCrossing }));
      else handled = false;
      break;
    default:
      handled = false;
  }
  if (handled) e.preventDefault();
}
