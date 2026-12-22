/**
 * Stems (separated instruments) for the recording's tracks. A track's stems file is named by
 * its sample range, so moving a marker simply means that track has no stems until it is
 * separated again; files of old ranges are removed by `prune`.
 */
import { readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { StemsTrack } from '../stems/types.js';
import type { EditContext } from './context.js';

export interface TrackRange {
  trackId: string;
  title: string;
  /** Samples. */
  start: number;
  end: number;
}

export class StemsFeature {
  constructor(private readonly ctx: EditContext) {}

  /** Kept with the cache: stems belong to the recording, not to the edits. */
  get dir(): string {
    return join(dirname(this.ctx.project.cache.analysis), 'stems', 'htdemucs_6s');
  }

  tracks(trackIds?: readonly string[]): TrackRange[] {
    const ms = this.ctx.project.markers;
    const all = ms.map((m, i) => ({ trackId: m.id, title: m.title || `Track ${i + 1}`, start: m.sample, end: ms[i + 1]?.sample ?? this.ctx.wav.totalSamples }));
    return trackIds ? all.filter((t) => trackIds.includes(t.trackId)) : all;
  }

  fileFor(t: TrackRange): string {
    return join(this.dir, `${t.start}-${t.end}.wav`);
  }

  /** Where a track's stems file is (or would be), or null for an unknown track. */
  fileOf(trackId: string): string | null {
    const t = this.tracks([trackId])[0];
    return t ? this.fileFor(t) : null;
  }

  /** The stems file of a track, if it has been separated at its current range. */
  async pathOf(trackId: string): Promise<string | null> {
    const t = this.tracks([trackId])[0];
    if (!t) return null;
    const p = this.fileFor(t);
    return (await stat(p).catch(() => null)) ? p : null;
  }

  /** The separated tracks, with their size on disk. */
  async list(): Promise<StemsTrack[]> {
    const out: StemsTrack[] = [];
    for (const t of this.tracks()) {
      const s = await stat(this.fileFor(t)).catch(() => null);
      if (s) out.push({ trackId: t.trackId, bytes: s.size });
    }
    return out;
  }

  /** Delete stems: of the given tracks, or all. */
  async remove(trackIds?: readonly string[]): Promise<void> {
    if (!trackIds) return rm(this.dir, { recursive: true, force: true });
    for (const t of this.tracks(trackIds)) await rm(this.fileFor(t), { force: true });
  }

  /** Remove stems files of ranges no track has any more (after markers moved). */
  async prune(): Promise<void> {
    const keep = new Set(this.tracks().map((t) => `${t.start}-${t.end}.wav`));
    const files = await readdir(this.dir).catch(() => [] as string[]);
    // .part files belong to a separation in progress.
    for (const f of files) if (!keep.has(f) && !f.endsWith('.part')) await rm(join(this.dir, f), { force: true });
  }
}
