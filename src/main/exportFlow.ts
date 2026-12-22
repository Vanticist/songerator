/**
 * Export from the UI (FR-12, FR-13): plan → confirm replacing → ALAC export with verification
 * → optional Apple Music import. Progress goes to the renderer.
 */
import { appFolder } from '../core/appName.js';
import { app } from 'electron';
import { access } from 'node:fs/promises';
import { findWatchFolders, importToAppleMusic } from '../core/appleMusic.js';
import { buildChapterPlan, exportChapterFile } from '../core/chapters.js';
import { buildExportPlan } from '../core/exportPlan.js';
import { exportAlbum } from '../core/exporter.js';
import type { Session } from '../core/session.js';
import type { ExportInfo, ExportOutcome, ExportProgressEvent } from '../shared/api.js';
import { getSettings, updateSettings } from './appSettings.js';

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

export async function exportDir(): Promise<string> {
  const s = await getSettings();
  return s.exportDir || process.env.SG_EXPORT_DIR || appFolder(app.getPath('music'));
}

/** The watch folder from settings, or the single one found under Music (then remembered). */
export async function resolveWatchFolder(): Promise<{ folder: string | null; candidates: string[] }> {
  const s = await getSettings();
  if (s.appleMusicWatchFolder && (await exists(s.appleMusicWatchFolder))) return { folder: s.appleMusicWatchFolder, candidates: [] };
  // app.getPath('music') follows OneDrive folder redirection; homedir()/Music does not.
  const found = await findWatchFolders(process.env.SG_MUSIC_DIR || app.getPath('music'));
  if (found.length === 1) {
    await updateSettings({ appleMusicWatchFolder: found[0] });
    return { folder: found[0]!, candidates: [] };
  }
  return { folder: null, candidates: found };
}

export async function getExportInfo(session: Session): Promise<ExportInfo> {
  const dir = await exportDir();
  const plan = buildExportPlan(session.project, dir);
  const { album } = session.project;
  const warnings: string[] = [];
  if (!album.title.trim()) warnings.push('No album title: the album will be called "Untitled Album".');
  if (!album.albumArtist.trim()) warnings.push('No album artist: it will be filed under "Unknown Artist".');
  if (!album.coverArt) warnings.push('No cover art.');
  const untitled = plan.tracks.filter((t) => /^Track \d+$/.test(t.title)).length;
  if (untitled) warnings.push(`${untitled} of ${plan.tracks.length} tracks have no title yet.`);
  let existing = 0;
  for (const t of plan.tracks) if (await exists(t.path)) existing++;
  const settings = await getSettings();
  const wf = await resolveWatchFolder();
  return {
    exportDir: dir,
    albumDir: plan.albumDir,
    tracks: plan.tracks.map((t) => ({ fileName: t.fileName, title: t.title, artist: t.artist, samples: t.end - t.start })),
    addToAppleMusic: settings.addToAppleMusic,
    oneFile: settings.exportOneFile ?? false,
    oneFileFormat: settings.oneFileFormat ?? 'm4a',
    oneFileDir: buildChapterPlan(session.project, dir).dir,
    watchFolder: wf.folder,
    watchFolderCandidates: wf.candidates,
    warnings,
    existing,
  };
}

export async function runExport(session: Session, send: (e: ExportProgressEvent) => void): Promise<ExportOutcome> {
  const started = Date.now();
  const dir = await exportDir();
  const settings = await getSettings();
  try {
    const result = await exportAlbum(session.project, dir, {
      overwrite: true, // the renderer has already asked before replacing files
      onProgress: (e) => {
        if (e.phase === 'encoded') send({ phase: 'encoding', done: e.done, total: e.total, file: e.track.fileName });
        if (e.phase === 'verified') send({ phase: 'verifying', done: e.done, total: e.total, file: e.track.fileName });
      },
    });
    const outcome: Extract<ExportOutcome, { ok: true }> = {
      ok: true,
      albumDir: result.plan.albumDir,
      files: result.files,
      verifiedSamples: result.verification?.decodedTotal ?? 0,
      seconds: 0,
    };
    if (settings.exportOneFile) {
      // Its own folder, and never handed to Apple Music: the tracks are already there.
      send({ phase: 'oneFile', done: 0, total: 100 });
      const one = await exportChapterFile(session.project, dir, {
        format: settings.oneFileFormat ?? 'm4a',
        onProgress: (f) => send({ phase: 'oneFile', done: Math.round(f * 100), total: 100 }),
      });
      outcome.oneFile = { path: one.plan.audioPath, cuePath: one.plan.cuePath };
    }
    if (settings.addToAppleMusic) {
      const wf = await resolveWatchFolder();
      if (!wf.folder) {
        outcome.appleMusic = {
          status: 'no-folder',
          message:
            wf.candidates.length > 1
              ? 'Several Apple Music watch folders were found; choose one in the export window. Meanwhile, drag the files into Apple Music.'
              : 'Apple Music\'s "Automatically Add to Music" folder was not found. Drag the files from the export folder into the Apple Music window.',
        };
      } else {
        send({ phase: 'importing', done: 0, total: result.files.length });
        const forced = process.env.SG_APPLE_MUSIC_RUNNING; // tests: '0' or '1'
        outcome.appleMusic = await importToAppleMusic(result.files, wf.folder, {
          ...(forced ? { isRunning: async () => forced === '1' } : {}),
          onProgress: (p) => send({ phase: 'importing', done: p.resolved, total: p.total }),
        });
      }
    }
    outcome.seconds = (Date.now() - started) / 1000;
    send({ phase: 'done', done: result.files.length, total: result.files.length });
    return outcome;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
