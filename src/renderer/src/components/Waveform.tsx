/**
 * Zoomable waveform on a canvas (FR-02, FR-04).
 *
 * Drawn by hand rather than with wavesurfer.js: wavesurfer lays the waveform out as one
 * wide element, and a 3-hour file at single-sample zoom would be ~500 million pixels wide,
 * far beyond what a browser can lay out. Here the view is just (start sample, samples per
 * pixel), peaks come from a pyramid, and raw samples are fetched for deep zoom.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Marker, SamplesPayload } from '../../../shared/api';
import type { Suggestion } from '../../../core/model';
import type { Player } from '../lib/player';
import type { Pyramid } from '../lib/pyramid';
import { markerAtX, sampleAtX, suggestionAtX } from '../lib/waveformHit';
import { drawWaveform, RAW_SPP, RULER, type Drag } from '../lib/waveformPaint';
import { clampView, zoomAt, type View } from '../lib/view';

/** Below this many samples per pixel, draw from raw samples instead of peaks. */

interface Props {
  pyramid: Pyramid;
  markers: Marker[];
  selectedId: string | null;
  suggestions: Suggestion[];
  /** Sample of the selected suggestion, or null. */
  selectedSuggestion: number | null;
  view: View;
  player: Player;
  /** Listen: markers show where songs start but cannot be moved or selected. */
  readOnly?: boolean;
  /** The sample under the mouse (null when it leaves), for Shift+M. */
  onPointer?: (sample: number | null) => void;
  onView: (v: View) => void;
  onWidth: (w: number) => void;
  onSelect: (id: string | null) => void;
  onMoveMarker: (id: string, sample: number) => Promise<void>;
  onSelectSuggestion: (sample: number | null) => void;
  /** Dragging a suggestion accepts it where it is dropped. */
  onAcceptSuggestion: (sample: number, at: number) => Promise<void>;
  getSamples: (start: number, count: number) => Promise<SamplesPayload | null>;
}

export function Waveform(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const dirty = useRef(true);
  const drag = useRef<Drag | null>(null);
  const raw = useRef<SamplesPayload | null>(null);
  const rawPending = useRef<string | null>(null);
  const readyReported = useRef(false);

  // Redraw whenever inputs change.
  useEffect(() => {
    dirty.current = true;
  }, [props.pyramid, props.markers, props.selectedId, props.view, props.suggestions, props.selectedSuggestion]);

  // When the marker list changes, any finished drag preview is obsolete.
  useEffect(() => {
    if ((drag.current?.kind === 'marker' || drag.current?.kind === 'suggestion') && !drag.current.moved) drag.current = null;
  }, [props.markers]);

  // Fetch raw samples for deep zoom.
  useEffect(() => {
    const view = props.view;
    const pyramid = props.pyramid;
    const w = size.current.w;
    if (view.spp > RAW_SPP || w === 0) return;
    const visStart = Math.floor(view.start);
    const visEnd = Math.ceil(view.start + w * view.spp) + 1;
    const r = raw.current;
    if (r && r.start <= visStart && r.start + (r.channels[0]?.length ?? 0) >= Math.min(visEnd, pyramid.totalSamples)) return;
    const span = visEnd - visStart;
    const from = Math.max(0, visStart - span);
    const count = Math.min(pyramid.totalSamples - from, span * 3);
    const key = `${from}:${count}`;
    if (rawPending.current === key) return;
    rawPending.current = key;
    void propsRef.current.getSamples(from, count).then((res) => {
      if (rawPending.current !== key) return;
      rawPending.current = null;
      raw.current = res;
      dirty.current = true;
    });
  }, [props.view, props.pyramid]);

  useEffect(() => {
    raw.current = null;
    readyReported.current = false;
    wrapRef.current?.removeAttribute('data-ready');
  }, [props.pyramid]);

  // Size tracking.
  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: Math.floor(r.width), h: Math.floor(r.height), dpr };
      const c = canvasRef.current!;
      c.width = Math.floor(r.width * dpr);
      c.height = Math.floor(r.height * dpr);
      dirty.current = true;
      propsRef.current.onWidth(Math.floor(r.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function follow(p: Props) {
    const { w } = size.current;
    const x = (p.player.position - p.view.start) / p.view.spp;
    if (x > w * 0.97 || x < 0) {
      p.onView(clampView({ ...p.view, start: p.player.position - w * p.view.spp * 0.03 }, p.pyramid.totalSamples, w));
    }
  }

  /** Pointer x within the canvas. */
  function xAt(clientX: number): number {
    return clientX - wrapRef.current!.getBoundingClientRect().left;
  }

  function sampleAt(clientX: number): number {
    const p = propsRef.current;
    return sampleAtX(p.view, xAt(clientX), p.pyramid.totalSamples);
  }

  function hitMarker(clientX: number): Marker | null {
    const p = propsRef.current;
    return markerAtX(p.view, xAt(clientX), p.markers, p.selectedId);
  }

  function hitSuggestion(clientX: number): number | null {
    const p = propsRef.current;
    return suggestionAtX(p.view, xAt(clientX), p.suggestions);
  }

  /** The time ruler along the top: dragging there always scrubs, even over a marker. */
  function inRuler(clientY: number): boolean {
    return clientY - wrapRef.current!.getBoundingClientRect().top < RULER;
  }

  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = propsRef.current;
    const ruler = inRuler(e.clientY);
    const m = p.readOnly || ruler ? null : hitMarker(e.clientX);
    const sug = m || p.readOnly || ruler ? null : hitSuggestion(e.clientX);
    if (sug !== null) {
      p.onSelectSuggestion(sug);
      drag.current = { kind: 'suggestion', origin: sug, sample: sug, moved: false, startX: e.clientX };
      dirty.current = true;
      return;
    }
    if (m) {
      p.onSelect(m.id);
      drag.current = m.sample === 0 ? null : { kind: 'marker', id: m.id, sample: m.sample, moved: false, startX: e.clientX };
      return;
    }
    p.onSelect(null);
    p.player.seek(sampleAt(e.clientX));
    drag.current = { kind: 'seek', startX: e.clientX, scrubbing: false };
    dirty.current = true;
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    propsRef.current.onPointer?.(sampleAt(e.clientX));
    if (!d) {
      const el = wrapRef.current!;
      const ruler = inRuler(e.clientY);
      const editable = !ruler && !propsRef.current.readOnly && (hitMarker(e.clientX)?.sample || hitSuggestion(e.clientX) !== null);
      el.style.cursor = ruler ? 'col-resize' : editable ? 'ew-resize' : 'text';
      return;
    }
    if (d.kind === 'marker' || d.kind === 'suggestion') {
      if (Math.abs(e.clientX - d.startX) > 2) d.moved = true;
      if (d.moved) d.sample = Math.max(1, sampleAt(e.clientX));
    } else {
      if (!d.scrubbing && Math.abs(e.clientX - d.startX) > 3) {
        d.scrubbing = true;
        propsRef.current.player.beginScrub();
      }
      if (d.scrubbing) propsRef.current.player.scrubTo(sampleAt(e.clientX));
    }
    dirty.current = true;
  }

  async function onPointerUp() {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'seek') {
      if (d.scrubbing) propsRef.current.player.endScrub();
      drag.current = null;
    } else if (d.moved) {
      d.moved = false; // keep showing the preview until the new state arrives
      try {
        if (d.kind === 'suggestion') await propsRef.current.onAcceptSuggestion(d.origin, d.sample);
        else await propsRef.current.onMoveMarker(d.id, d.sample);
      } finally {
        if (drag.current === d) drag.current = null;
        dirty.current = true;
      }
    } else {
      drag.current = null;
    }
    dirty.current = true;
  }

  function draw() {
    const c = canvasRef.current;
    if (!c) return;
    const { w, h, dpr } = size.current;
    if (w === 0 || h === 0) return;
    const p = propsRef.current;
    drawWaveform(c.getContext('2d')!, {
      w,
      h,
      dpr,
      view: p.view,
      pyramid: p.pyramid,
      markers: p.markers,
      suggestions: p.suggestions,
      selectedId: p.selectedId,
      selectedSuggestion: p.selectedSuggestion,
      raw: raw.current,
      drag: drag.current,
    });
    if (!readyReported.current) {
      readyReported.current = true;
      wrapRef.current?.setAttribute('data-ready', 'true');
      (window as unknown as { __waveformReadyAt?: number }).__waveformReadyAt = performance.now();
    }
  }

  // Every frame (the player's clock): move the playhead line, follow it while playing, and
  // repaint the waveform only when something on it changed. Repainting a whole waveform every
  // frame kept the GPU busy ~200 ms per frame on a 1-hour file (milestone 12).
  useEffect(
    () =>
      props.player.onFrame((pos, playing) => {
        const p = propsRef.current;
        if (playing && !drag.current) follow(p);
        if (dirty.current) {
          dirty.current = false;
          draw();
        }
        const ph = playheadRef.current;
        if (ph) {
          const x = Math.round((pos - p.view.start) / p.view.spp);
          const visible = x >= 0 && x <= size.current.w;
          ph.style.transform = `translateX(${x}px)`;
          ph.style.visibility = visible ? 'visible' : 'hidden';
        }
      }),
    [props.player],
  );

  // Wheel: scroll, Ctrl+wheel zooms around the cursor. Needs a non-passive listener.
  useEffect(() => {
    const el = wrapRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = propsRef.current;
      const { w } = size.current;
      const x = e.clientX - el.getBoundingClientRect().left;
      if (e.ctrlKey || e.metaKey) {
        const anchor = p.view.start + x * p.view.spp;
        p.onView(zoomAt(p.view, Math.exp(e.deltaY * 0.002), anchor, x, p.pyramid.totalSamples, w));
      } else {
        const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        p.onView(clampView({ ...p.view, start: p.view.start + dx * p.view.spp }, p.pyramid.totalSamples, w));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div
      ref={wrapRef}
      data-testid="waveform"
      className="relative h-full w-full"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => propsRef.current.onPointer?.(null)}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div ref={playheadRef} data-testid="playhead" className="pointer-events-none absolute inset-y-0 left-0 w-px bg-slate-50 will-change-transform">
        {/* The head, in the ruler, as in a video editor. */}
        <div className="absolute top-0 -left-[5px] h-0 w-0 border-x-[5.5px] border-t-[8px] border-x-transparent border-t-slate-50" />
      </div>
    </div>
  );
}
