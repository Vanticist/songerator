/**
 * "Jam" (chords and beats): runs the analysis in the background worker process, one job at a
 * time; it stops when the project closes.
 */
import { app } from 'electron';
import { join } from 'node:path';
import type { Session } from '../core/session.js';
import type { ToolId } from '../core/tools.js';
import type { JamStatus } from '../core/jam/types.js';
import type { JamJobRequest } from '../core/jam/job.js';
import { getSettings } from './appSettings.js';
import { BackgroundJob } from './backgroundJob.js';
import { tools } from './toolsFlow.js';

const job = new BackgroundJob('analysis');

export function cancelJam(): void {
  job.cancel();
}

/** Stop the job if it belongs to this session (called when the project closes). */
export function stopFor(session: Session | null): void {
  job.stopFor(session);
}

export async function startJam(
  session: Session,
  trackIds: string[],
  send: (s: JamStatus) => void,
): Promise<{ ok: true } | { ok: false; error: string; needsTools?: ToolId[] }> {
  const [beat, chord] = await Promise.all([tools().path('beat-model'), tools().path('chord-model')]);
  const missing = [...(beat ? [] : ['beat-model' as const]), ...(chord ? [] : ['chord-model' as const])];
  if (missing.length) return { ok: false, error: 'The beat and chord models are needed', needsTools: missing };
  if (job.busy) return { ok: false, error: 'Chords are already being worked out' };
  if (!trackIds.length) return { ok: false, error: 'Choose at least one song' };

  // Separated songs: chords from their instruments, without vocals and drums (milestone 16).
  const stems = new Map<string, string>();
  for (const id of trackIds) {
    const p = await session.stems.pathOf(id);
    if (p) stems.set(id, p);
  }
  const req: JamJobRequest = {
    wav: session.wav,
    sha256: session.project.source.sha256,
    cachePath: session.jam.path,
    pieces: session.jam.pieces(trackIds, stems),
    valid: session.jam.pieces(),
    beatModelDir: tools().dir('beat-model'),
    chordModelDir: tools().dir('chord-model'),
    devicesPath: join(app.getPath('userData'), 'jam-devices.json'),
    gpu: (await getSettings()).jamDevice !== 'cpu',
  };
  job.start(session, { kind: 'jam', req }, send);
  return { ok: true };
}
