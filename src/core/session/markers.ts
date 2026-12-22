/** Placing, moving, removing and naming markers (FR-03 … FR-07). */
import { addMarker, moveMarker, removeMarker, updateMarker, type Marker, type MarkerOrigin } from '../model.js';
import { clampSample, placeMarker, type EditContext } from './context.js';
import type { SessionState } from './state.js';

export type TrackFields = Partial<Pick<Marker, 'title' | 'artist' | 'comment' | 'excluded'>>;

export class MarkerEdits {
  constructor(private readonly ctx: EditContext) {}

  async add(sample: number, origin: MarkerOrigin = 'user', title = ''): Promise<{ state: SessionState; marker: Marker }> {
    const s = await placeMarker(this.ctx, sample);
    const next = addMarker(this.ctx.project, { sample: s, origin, title });
    const marker = next.markers.find((m) => m.sample === s)!;
    return { state: this.ctx.commit(next, 'Add marker'), marker };
  }

  async move(id: string, sample: number, opts: { snap?: boolean } = {}): Promise<SessionState> {
    const target = opts.snap === false ? clampSample(this.ctx, sample) : await placeMarker(this.ctx, sample);
    const current = this.ctx.project.markers.find((m) => m.id === id);
    if (current && current.sample === target) return this.ctx.state;
    return this.ctx.commit(moveMarker(this.ctx.project, id, target), 'Move marker');
  }

  /** Nudge without snapping, so 1 ms steps are not pulled back to the same zero crossing. */
  nudge(id: string, deltaSamples: number): SessionState {
    const m = this.find(id);
    return this.ctx.commit(moveMarker(this.ctx.project, id, clampSample(this.ctx, m.sample + deltaSamples)), 'Nudge marker');
  }

  remove(id: string): SessionState {
    return this.ctx.commit(removeMarker(this.ctx.project, id), 'Delete marker');
  }

  update(id: string, fields: TrackFields): SessionState {
    const m = this.find(id);
    const same = (Object.keys(fields) as (keyof TrackFields)[]).every((k) => m[k] === fields[k]);
    if (same) return this.ctx.state;
    const label = 'excluded' in fields ? (fields.excluded ? 'Exclude track' : 'Include track') : 'Edit track';
    return this.ctx.commit(updateMarker(this.ctx.project, id, fields), label);
  }

  private find(id: string): Marker {
    const m = this.ctx.project.markers.find((x) => x.id === id);
    if (!m) throw new Error(`No marker ${id}`);
    return m;
  }
}
