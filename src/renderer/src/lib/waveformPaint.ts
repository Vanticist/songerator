/**
 * Painting the waveform canvas: a pure function of what is shown (the Scene), one painter per
 * layer. No React here; Waveform.tsx decides when to paint.
 */
import type { Marker, SamplesPayload } from '../../../shared/api';
import type { Suggestion } from '../../../core/model';
import { MARKER_COLORS, rulerLabel } from './format';
import { levelFor, minMax, type Pyramid } from './pyramid';
import type { View } from './view';
import { theme } from './theme';

/** Height of the time ruler at the top, in CSS pixels. */
export const RULER = 24;
/** Below this many samples per pixel, real samples are drawn instead of peaks. */
export const RAW_SPP = 64;
const TICK_STEPS = [1e-4, 2e-4, 5e-4, 1e-3, 2e-3, 5e-3, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** A drag in progress: shown where the pointer is until it is committed. */
export type Drag =
  | { kind: 'marker'; id: string; sample: number; moved: boolean; startX: number }
  | { kind: 'suggestion'; origin: number; sample: number; moved: boolean; startX: number }
  | { kind: 'seek'; startX: number; scrubbing: boolean };

export interface Scene {
  w: number;
  h: number;
  dpr: number;
  view: View;
  pyramid: Pyramid;
  markers: Marker[];
  suggestions: Suggestion[];
  selectedId: string | null;
  selectedSuggestion: number | null;
  /** Raw samples around the view, for deep zoom. */
  raw: SamplesPayload | null;
  drag: Drag | null;
}

interface Geometry {
  bodyTop: number;
  bodyH: number;
  mid: number;
  amp: number;
  xOf: (sample: number) => number;
  total: number;
  sr: number;
}

export function drawWaveform(ctx: CanvasRenderingContext2D, sc: Scene): void {
  const { w, h, dpr, view, pyramid } = sc;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const bodyH = h - RULER;
  const g: Geometry = {
    bodyTop: RULER,
    bodyH,
    mid: RULER + bodyH / 2,
    amp: bodyH / 2 - 6,
    xOf: (s) => (s - view.start) / view.spp,
    total: pyramid.totalSamples,
    sr: pyramid.sampleRate,
  };
  ctx.fillStyle = theme.panel;
  ctx.fillRect(0, g.bodyTop, w, bodyH);
  paintExcluded(ctx, sc, g);
  paintCentreLine(ctx, sc, g);
  paintWave(ctx, sc, g);
  paintRuler(ctx, sc, g);
  paintSuggestions(ctx, sc, g);
  paintMarkers(ctx, sc, g);
  // The playhead is not painted here: it is an element over the canvas, moved every frame
  // without repainting the waveform (Waveform.tsx).
}

function paintExcluded(ctx: CanvasRenderingContext2D, sc: Scene, g: Geometry): void {
  const { w } = sc;
  const { bodyTop, bodyH, xOf, total } = g;
  // Excluded segments.
  const markers = sc.markers;
  for (let i = 0; i < markers.length; i++) {
    if (!markers[i]!.excluded) continue;
    const a = Math.max(0, xOf(markers[i]!.sample));
    const b = Math.min(w, xOf(i + 1 < markers.length ? markers[i + 1]!.sample : total));
    if (b <= a) continue;
    ctx.fillStyle = 'rgba(127, 29, 29, 0.25)';
    ctx.fillRect(a, bodyTop, b - a, bodyH);
  }
}

function paintCentreLine(ctx: CanvasRenderingContext2D, sc: Scene, g: Geometry): void {
  const { w } = sc;
  const { mid } = g;
  // Centre line.
  ctx.fillStyle = theme.grid;
  ctx.fillRect(0, Math.round(mid), w, 1);
}

function paintWave(ctx: CanvasRenderingContext2D, sc: Scene, g: Geometry): void {
  const { w, view, pyramid } = sc;
  const { mid, amp, xOf, total } = g;
  // Waveform.
  const endX = Math.min(w, xOf(total));
  const r = sc.raw;
  const rawLen = r?.channels[0]?.length ?? 0;
  const rawCovers = view.spp <= RAW_SPP && r && r.start <= Math.floor(view.start) && r.start + rawLen >= Math.min(total, Math.ceil(view.start + w * view.spp));
  if (rawCovers && r) {
    const colors = ['rgba(96, 165, 250, 0.9)', 'rgba(244, 114, 182, 0.7)'];
    r.channels.slice(0, 2).forEach((ch, ci) => {
      ctx.strokeStyle = colors[ci]!;
      ctx.fillStyle = colors[ci]!;
      if (view.spp >= 1) {
        for (let x = 0; x < endX; x++) {
          const s0 = Math.floor(view.start + x * view.spp) - r.start;
          const s1 = Math.max(s0 + 1, Math.floor(view.start + (x + 1) * view.spp) - r.start);
          let mn = 1;
          let mx = -1;
          for (let i = s0; i < s1 && i < rawLen; i++) {
            const v = ch[i]!;
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
          if (mx < mn) continue;
          column(ctx, x, mid - mx * amp, mid - mn * amp + 1);
        }
      } else {
        // Individual samples: a line through them, and dots when they are far apart.
        const first = Math.max(0, Math.floor(view.start) - r.start);
        const last = Math.min(rawLen - 1, Math.ceil(view.start + w * view.spp) - r.start + 1);
        ctx.beginPath();
        ctx.lineWidth = 1.5;
        for (let i = first; i <= last; i++) {
          const x = xOf(r.start + i);
          const y = mid - ch[i]! * amp;
          if (i === first) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        if (1 / view.spp >= 6) {
          for (let i = first; i <= last; i++) {
            ctx.beginPath();
            ctx.arc(xOf(r.start + i), mid - ch[i]! * amp, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    });
  } else {
    const level = levelFor(pyramid, view.spp);
    ctx.fillStyle = theme.wave;
    for (let x = 0; x < endX; x++) {
      const mm = minMax(level, view.start + x * view.spp, view.start + (x + 1) * view.spp);
      if (!mm) continue;
      column(ctx, x, mid - (mm[1] / 32768) * amp, mid - (mm[0] / 32768) * amp + 1);
    }
  }
}

/**
 * One pixel column of the waveform, from y `top` to `bottom`. Filled rectangles, not a stroked
 * path: with display scaling (e.g. 125 %) a path of ~1000 vertical strokes took the GPU ~280 ms
 * to draw, rectangles under 1 ms (milestone 12).
 */
export function column(ctx: CanvasRenderingContext2D, x: number, top: number, bottom: number): void {
  ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
}

function paintRuler(ctx: CanvasRenderingContext2D, sc: Scene, g: Geometry): void {
  const { w, view } = sc;
  const { xOf, sr } = g;
  // Ruler.
  ctx.fillStyle = theme.sunken;
  ctx.fillRect(0, 0, w, RULER);
  const secPerPx = view.spp / sr;
  const step = TICK_STEPS.find((s) => s / secPerPx >= 90) ?? 3600;
  const t0 = Math.floor(view.start / sr / step) * step;
  ctx.fillStyle = theme.textFaint;
  ctx.font = '10px "Segoe UI Variable Text", "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  for (let t = t0; ; t += step) {
    const x = xOf(t * sr);
    if (x > w) break;
    if (x < -50) continue;
    ctx.fillRect(Math.round(x), RULER - 7, 1, 7);
    ctx.fillText(rulerLabel(Number(t.toFixed(6)), step), x + 3, 9);
  }
}

function paintSuggestions(ctx: CanvasRenderingContext2D, sc: Scene, g: Geometry): void {
  const { w, h } = sc;
  const { xOf } = g;
  // Suggestions: dashed until accepted (spec §10).
  const dg = sc.drag;
  ctx.setLineDash([5, 4]);
  for (const sg of sc.suggestions) {
    const sample = dg?.kind === 'suggestion' && dg.origin === sg.sample ? dg.sample : sg.sample;
    const x = Math.round(xOf(sample)) + 0.5;
    if (x < -2 || x > w + 2) continue;
    const selected = sg.sample === sc.selectedSuggestion;
    const ai = sg.origin === 'ai';
    ctx.strokeStyle = selected ? '#e2e8f0' : ai ? 'rgba(34, 211, 238, 0.85)' : 'rgba(148, 163, 184, 0.85)';
    ctx.lineWidth = selected ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, RULER);
    ctx.lineTo(x, h);
    ctx.stroke();
    // A small diamond in the ruler marks it as a suggestion.
    ctx.setLineDash([]);
    ctx.fillStyle = selected ? '#e2e8f0' : ai ? '#22d3ee' : '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(x, RULER - 12);
    ctx.lineTo(x + 5, RULER - 7);
    ctx.lineTo(x, RULER - 2);
    ctx.lineTo(x - 5, RULER - 7);
    ctx.fill();
    if (sg.title) {
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(sg.title, x + 7, RULER + 14, 180);
    }
    ctx.setLineDash([5, 4]);
  }
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
}

function paintMarkers(ctx: CanvasRenderingContext2D, sc: Scene, g: Geometry): void {
  const { w, h, markers } = sc;
  const { xOf } = g;
  // Markers.
  const d = sc.drag;
  markers.forEach((m, i) => {
    const sample = d?.kind === 'marker' && d.id === m.id && (d.moved || d.sample !== m.sample) ? d.sample : m.sample;
    const x = Math.round(xOf(sample)) + 0.5;
    if (x < -40 || x > w + 2) return;
    const selected = m.id === sc.selectedId;
    const color = MARKER_COLORS[m.origin] ?? MARKER_COLORS.user!;
    ctx.strokeStyle = color;
    ctx.globalAlpha = selected ? 1 : 0.8;
    ctx.lineWidth = selected ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, RULER);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    // Flag with the track number.
    const label = String(i + 1);
    const fw = ctx.measureText(label).width + 8;
    ctx.fillStyle = color;
    ctx.fillRect(x, RULER - 14, fw, 14);
    ctx.fillStyle = '#111827';
    ctx.fillText(label, x + 4, RULER - 7);
    if (selected) {
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(x + 0.5, RULER - 13.5, fw - 1, 13);
    }
    ctx.globalAlpha = 1;
  });
}
