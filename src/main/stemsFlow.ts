/**
 * Stems: separate chosen tracks in the background worker, list and delete them, and export
 * them as ALAC. One separation at a time; it stops when the project closes.
 */
import { app, shell } from 'electron';
import { mkdir } from 'node:fs/promises';
import { join, parse } from 'node:path';
import { buildExportPlan } from '../core/exportPlan.js';
import { sanitizeName } from '../core/paths.js';
import type { Session } from '../core/session.js';
import { exportStems as writeStems } from '../core/stems/export.js';
import type { StemsJobRequest } from '../core/stems/job.js';
import { STEMS, type StemsStatus } from '../core/stems/types.js';
import type { ToolId } from '../core/tools.js';
import { getSettings } from './appSettings.js';
import { BackgroundJob } from './backgroundJob.js';
import { exportDir } from './exportFlow.js';
import { tools } from './toolsFlow.js';

const job = new BackgroundJob('separation');

export function cancelStems(): void {
  job.cancel();
}

export function stopFor(session: Session | null): void {
  job.stopFor(session);
}

export async function startStems(
  session: Session,
  trackIds: string[],
  send: (s: StemsStatus) => void,
): Promise<{ ok: true } | { ok: false; error: string; needsTools?: ToolId[] }> {
  if (!(await tools().path('stem-model'))) return { ok: false, error: 'The stems model is needed', needsTools: ['stem-model'] };
  if (job.busy) return { ok: false, error: 'Songs are already being separated' };
  if (!trackIds.length) return { ok: false, error: 'Choose at least one song' };
  await session.stems.prune();
  const done = new Set((await session.stems.list()).map((t) => t.trackId));
  const sr = session.wav.sampleRate;
  const tracks = session.stems
    .tracks(trackIds)
    .filter((t) => !done.has(t.trackId))
    .map((t) => ({ start: t.start / sr, end: t.end / sr, outPath: session.stems.fileFor(t), title: t.title }));
  if (!tracks.length) return { ok: false, error: 'Those songs are already separated' };
  await mkdir(session.stems.dir, { recursive: true });
  const req: StemsJobRequest = {
    wav: session.wav,
    tracks,
    modelDir: tools().dir('stem-model'),
    devicesPath: join(app.getPath('userData'), 'jam-devices.json'),
    gpu: (await getSettings()).jamDevice !== 'cpu',
  };
  job.start(session, { kind: 'stems', req }, send);
  return { ok: true };
}

export async function deleteStems(session: Session, trackIds: string[] | null): Promise<void> {
  if (job.busy) throw new Error('Wait for the separation to finish, or stop it, first');
  await session.stems.remove(trackIds ?? undefined);
}

/**
 * Export the stems of these tracks (with `mix`, also the current mix) into
 * "<album folder>\Stems\<track file name>\". Returns the Stems folder.
 */
export async function exportStems(session: Session, trackIds: string[], mix: number[] | null): Promise<{ folder: string; files: number }> {
  const plan = buildExportPlan(session.project, await exportDir());
  const folder = join(plan.albumDir, 'Stems');
  let files = 0;
  for (const id of trackIds) {
    const i = session.project.markers.findIndex((m) => m.id === id);
    const m = session.project.markers[i];
    const path = await session.stems.pathOf(id);
    if (!m || !path) continue;
    // Named like the album's file; excluded tracks (not in the album) by their number and title.
    const planned = plan.tracks.find((p) => p.start === m.sample);
    const title = planned?.title ?? (m.title.trim() || `Track ${i + 1}`);
    const written = await writeStems({
      stemsPath: path,
      dir: join(folder, planned ? parse(planned.fileName).name : sanitizeName(`${String(i + 1).padStart(2, '0')} ${title}`)),
      title,
      artist: planned?.artist ?? (m.artist?.trim() || session.project.album.albumArtist),
      album: session.project.album.title,
      stems: STEMS,
      ...(mix ? { mix } : {}),
    });
    files += written.length;
  }
  if (!files) throw new Error('None of those songs has been separated yet');
  if (!process.env.SG_NO_SHELL) void shell.openPath(folder);
  return { folder, files };
}
