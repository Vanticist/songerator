/** The visible part of the waveform: first sample at the left edge and samples per CSS pixel. */
export interface View {
  start: number;
  spp: number;
}

/** Deepest zoom: 32 pixels per sample, so single samples are clearly visible (FR-02). */
export const MIN_SPP = 1 / 32;

export function clampView(v: View, total: number, width: number): View {
  const w = Math.max(1, width);
  const maxSpp = Math.max(MIN_SPP, total / w);
  const spp = Math.min(maxSpp, Math.max(MIN_SPP, v.spp));
  const maxStart = Math.max(0, total - w * spp);
  return { spp, start: Math.min(maxStart, Math.max(0, v.start)) };
}

export function fitView(total: number, width: number): View {
  return clampView({ start: 0, spp: total / Math.max(1, width) }, total, width);
}

/** Zoom by `factor` (>1 zooms out) keeping `anchorSample` under pixel `anchorX`. */
export function zoomAt(v: View, factor: number, anchorSample: number, anchorX: number, total: number, width: number): View {
  const spp = v.spp * factor;
  return clampView({ spp, start: anchorSample - anchorX * spp }, total, width);
}

/** Centre the view on a sample. */
export function centerOn(v: View, sample: number, total: number, width: number): View {
  return clampView({ ...v, start: sample - (width * v.spp) / 2 }, total, width);
}
