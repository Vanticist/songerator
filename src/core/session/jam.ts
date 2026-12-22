/** Jam mode's cached analysis for the recording, and which pieces it should cover. */
import { dirname, join } from 'node:path';
import { planPieces, readJam, setDownbeat, type Range } from '../jam/analyze.js';
import type { JamAnalysis } from '../jam/types.js';
import type { EditContext } from './context.js';

export class JamFeature {
  constructor(private readonly ctx: EditContext) {}

  /** Kept with the cache: it belongs to the recording, not to the edits. */
  get path(): string {
    return join(dirname(this.ctx.project.cache.analysis), 'jam.json');
  }

  get(): Promise<JamAnalysis | null> {
    return readJam(this.path, this.ctx.project.source.sha256);
  }

  /**
   * Pieces for the given tracks (marker ids), or for every track: one per track, split when
   * long, so chords and bars restart where songs do. A track with a stems file (`stems`, by
   * marker id) gets its chords from the instruments.
   */
  pieces(trackIds?: readonly string[], stems: ReadonlyMap<string, string> = new Map()): Range[] {
    const { sampleRate: sr, totalSamples } = this.ctx.wav;
    const ms = this.ctx.project.markers;
    const tracks = ms.map((m, i) => ({ id: m.id, start: m.sample / sr, end: (ms[i + 1]?.sample ?? totalSamples) / sr }));
    return (trackIds ? tracks.filter((t) => trackIds.includes(t.id)) : tracks).flatMap((t) => {
      const path = stems.get(t.id);
      return planPieces([t]).map((r) => (path ? { ...r, stems: { path, offset: r.start - t.start } } : r));
    });
  }

  /** "This is 1": bars of the piece at `t` start on the beat nearest `t` (null clears it). Remembered with the recording. */
  setDownbeat(t: number | null, at: number): Promise<JamAnalysis | null> {
    return setDownbeat(this.path, this.ctx.project.source.sha256, t, at);
  }
}
