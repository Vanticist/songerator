/** Markers from a tracklist, CUE sheet or Audacity labels (FR-10). */
import type { ParseResult } from '../markersIO.js';
import { replaceMarkers, type Marker, type MarkerOrigin } from '../model.js';
import { formatTime } from '../time.js';
import { placeMarker, type EditContext } from './context.js';
import type { SessionState } from './state.js';

export interface ImportOptions {
  /** "replace" swaps all markers (keeping one at 0); "add" merges with the existing ones. */
  mode: 'replace' | 'add';
  /** Fill empty album fields from the import. */
  applyAlbum?: boolean;
  origin?: MarkerOrigin;
  label?: string;
}

type NewMarker = Omit<Marker, 'id'>;

export class MarkerImport {
  constructor(private readonly ctx: EditContext) {}

  /** Snapped, as one undo step. Times past the end are counted in `outside`. */
  async apply(parsed: Pick<ParseResult, 'markers' | 'album'>, opts: ImportOptions): Promise<{ state: SessionState; imported: number; outside: number }> {
    const { incoming, outside } = await this.place(parsed, opts.origin ?? 'import');
    if (!incoming.length) throw new Error(outside ? 'Every timestamp is past the end of the recording' : 'No timestamps found');

    const p = this.ctx.project;
    const base: NewMarker[] =
      opts.mode === 'replace' ? [{ sample: 0, title: '', artist: null, excluded: false, origin: 'user' }] : p.markers.map(({ id: _id, ...rest }) => rest);
    const merged = this.merge(base, incoming);
    let next = { ...replaceMarkers(p, merged), suggestions: [] };
    if (opts.applyAlbum) {
      const a = next.album;
      const i = parsed.album;
      next = {
        ...next,
        album: {
          ...a,
          title: a.title || i.title || '',
          albumArtist: a.albumArtist || i.albumArtist || '',
          year: a.year ?? i.year ?? null,
          genre: a.genre || i.genre || '',
        },
      };
    }
    return { state: this.ctx.commit(next, opts.label ?? `Import ${incoming.length} markers`), imported: incoming.length, outside };
  }

  private async place(parsed: Pick<ParseResult, 'markers'>, origin: MarkerOrigin): Promise<{ incoming: NewMarker[]; outside: number }> {
    const { sampleRate: sr, totalSamples: total } = this.ctx.wav;
    let outside = 0;
    const incoming: NewMarker[] = [];
    for (const m of parsed.markers) {
      const raw = Math.round(m.seconds * sr);
      if (raw < 0 || raw >= total) {
        outside++;
        continue;
      }
      // Times under half a second name the first track rather than adding a marker.
      const sample = raw < sr / 2 ? 0 : await placeMarker(this.ctx, raw);
      incoming.push({ sample, title: m.title, artist: m.artist ?? null, excluded: m.excluded ?? false, origin });
    }
    return { incoming, outside };
  }

  /** Same sample: the import names the existing marker. Markers under 1 s apart are an error. */
  private merge(base: NewMarker[], incoming: NewMarker[]): NewMarker[] {
    const sr = this.ctx.wav.sampleRate;
    const merged = [...base];
    for (const m of incoming) {
      const same = merged.findIndex((x) => x.sample === m.sample);
      if (same >= 0) merged[same] = { ...merged[same]!, title: m.title || merged[same]!.title, artist: m.artist ?? merged[same]!.artist };
      else merged.push(m);
    }
    merged.sort((a, b) => a.sample - b.sample);
    for (let i = 1; i < merged.length; i++) {
      if (merged[i]!.sample - merged[i - 1]!.sample < sr) {
        const t = (x: NewMarker) => `${formatTime(x.sample / sr)}${x.title ? ` "${x.title}"` : ''}`;
        throw new Error(`Two markers would be less than 1 second apart: ${t(merged[i - 1]!)} and ${t(merged[i]!)}`);
      }
    }
    return merged;
  }
}
