/** Overview strip: the whole recording, the visible window, markers and playhead. Click or drag to navigate. */
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Marker } from '../../../shared/api';
import type { Suggestion } from '../../../core/model';
import { MARKER_COLORS } from '../lib/format';
import type { Player } from '../lib/player';
import { levelFor, minMax, type Pyramid } from '../lib/pyramid';
import { centerOn, type View } from '../lib/view';
import { column } from '../lib/waveformPaint';
import { theme } from '../lib/theme';

interface Props {
  pyramid: Pyramid;
  markers: Marker[];
  suggestions: Suggestion[];
  view: View;
  /** Width of the main waveform in CSS px, to size the viewport box. */
  mainWidth: number;
  player: Player;
  onView: (v: View) => void;
}

export function Overview(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });
  const bg = useRef<ImageData | null>(null);
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const dragging = useRef(false);

  // The waveform part only changes with the file or the size, so cache it as an image.
  const renderBackground = () => {
    const c = canvasRef.current;
    const { w, h, dpr } = size.current;
    if (!c || !w) return;
    const ctx = c.getContext('2d')!;
    const { pyramid } = propsRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.sunken;
    ctx.fillRect(0, 0, w, h);
    const spp = pyramid.totalSamples / w;
    const level = levelFor(pyramid, spp);
    const mid = h / 2;
    ctx.fillStyle = theme.waveDim;
    for (let x = 0; x < w; x++) {
      const mm = minMax(level, x * spp, (x + 1) * spp);
      if (!mm) continue;
      column(ctx, x, mid - (mm[1] / 32768) * (mid - 2), mid - (mm[0] / 32768) * (mid - 2) + 1);
    }
    bg.current = ctx.getImageData(0, 0, c.width, c.height);
  };

  // Markers and the visible window are painted over the cached waveform when they change; the
  // playhead is an element moved by the player's clock, so playing repaints nothing here.
  const paint = () => {
    const c = canvasRef.current;
    const { w, h, dpr } = size.current;
    if (!c || !bg.current || !w) return;
    const ctx = c.getContext('2d')!;
    ctx.putImageData(bg.current, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = propsRef.current;
    const total = p.pyramid.totalSamples;
    const k = w / total;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    for (const sg of p.suggestions) ctx.fillRect(Math.round(sg.sample * k), h - 8, 1, 8);
    for (const m of p.markers) {
      ctx.fillStyle = MARKER_COLORS[m.origin] ?? MARKER_COLORS.user!;
      ctx.fillRect(Math.round(m.sample * k), 0, 1, h);
    }
    const vx = p.view.start * k;
    const vw = Math.max(2, p.mainWidth * p.view.spp * k);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(vx, 0, vw, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.strokeRect(vx + 0.5, 0.5, vw - 1, h - 1);
  };

  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: Math.floor(r.width), h: Math.floor(r.height), dpr };
      canvasRef.current!.width = Math.floor(r.width * dpr);
      canvasRef.current!.height = Math.floor(r.height * dpr);
      renderBackground();
      paint();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    renderBackground();
    paint();
  }, [props.pyramid]);

  useEffect(paint, [props.markers, props.suggestions, props.view, props.mainWidth]);

  const playheadRef = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      props.player.onFrame((pos) => {
        const ph = playheadRef.current;
        const total = propsRef.current.pyramid.totalSamples;
        if (ph && total) ph.style.transform = `translateX(${Math.round((pos / total) * size.current.w)}px)`;
      }),
    [props.player],
  );

  const navigate = (clientX: number) => {
    const p = propsRef.current;
    const x = clientX - wrapRef.current!.getBoundingClientRect().left;
    const sample = (x / size.current.w) * p.pyramid.totalSamples;
    p.onView(centerOn(p.view, sample, p.pyramid.totalSamples, p.mainWidth));
  };

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full cursor-pointer"
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture(e.pointerId);
        dragging.current = true;
        navigate(e.clientX);
      }}
      onPointerMove={(e) => dragging.current && navigate(e.clientX)}
      onPointerUp={() => (dragging.current = false)}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div ref={playheadRef} className="pointer-events-none absolute inset-y-0 left-0 w-px bg-slate-50 will-change-transform" />
    </div>
  );
}
