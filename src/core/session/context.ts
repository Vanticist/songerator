/**
 * What an editing feature may use from the Session: read the project and the audio, and
 * commit a new project as one undo step. Features depend on this, not on Session, so each can
 * be tested with a stub and none can reach into the others.
 */
import type { Project } from '../model.js';
import { snapToZeroCrossing } from '../snap.js';
import type { WavInfo } from '../wav.js';
import type { SessionState } from './state.js';

export interface EditContext {
  readonly project: Project;
  readonly wav: WavInfo;
  /** The recording's folder in the library (imported cover art is copied here). */
  readonly dataDir: string;
  /** The current state, for edits that turn out to change nothing. */
  readonly state: SessionState;
  /** Make `next` the project as one undo step labelled `label` (no-op if unchanged). */
  commit(next: Project, label: string): SessionState;
}

/** A sample index inside the recording. */
export function clampSample(ctx: EditContext, sample: number): number {
  return Math.max(0, Math.min(ctx.wav.totalSamples - 1, Math.round(sample)));
}

/** Where a marker placed at `sample` lands: snapped to a zero crossing when snapping is on. */
export async function placeMarker(ctx: EditContext, sample: number): Promise<number> {
  const s = clampSample(ctx, sample);
  const { snapToZeroCrossing: on, snapWindowMs } = ctx.project.settings;
  if (!on || s <= 0) return s;
  return (await snapToZeroCrossing(ctx.wav, s, snapWindowMs)).sample;
}
