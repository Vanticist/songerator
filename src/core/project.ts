/** Project file (*.csproj.json) load/save. The pure model lives in model.ts. */
import { readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { DEFAULT_SETTINGS, validateMarkers, type Project } from './model.js';

export * from './model.js';

// ---- Project file (*.csproj.json) ----------------------------------------------------

/**
 * Save a project. Cache paths (and cover art) are stored relative to the project file,
 * so the project and its cache folder can be moved together. Written atomically.
 */
export async function saveProject(project: Project, projectPath: string): Promise<void> {
  const dir = dirname(resolve(projectPath));
  // Paths inside the project folder are stored relative; anything else (e.g. a WAV source
  // used directly as the cache) stays absolute.
  const rel = (p: string) => {
    if (!isAbsolute(p)) return p;
    const r = relative(dir, p);
    return r && !r.startsWith('..') && !isAbsolute(r) ? r.split('\\').join('/') : p;
  };
  const out: Project = {
    ...project,
    cache: { wav: rel(project.cache.wav), peaks: rel(project.cache.peaks), analysis: rel(project.cache.analysis) },
    album: { ...project.album, coverArt: project.album.coverArt ? rel(project.album.coverArt) : null },
  };
  const tmp = `${projectPath}.tmp`;
  await writeFile(tmp, JSON.stringify(out, null, 2) + '\n', 'utf8');
  await rename(tmp, projectPath);
}

/** Load a project, resolving relative paths against the project file and checking invariants. */
export async function loadProject(projectPath: string): Promise<Project> {
  const dir = dirname(resolve(projectPath));
  const p = JSON.parse(await readFile(projectPath, 'utf8')) as Project;
  if (p.version !== 1) throw new Error(`Unsupported project version ${String(p.version)}`);
  const abs = (x: string) => resolve(dir, x);
  const project: Project = {
    ...p,
    cache: { wav: abs(p.cache.wav), peaks: abs(p.cache.peaks), analysis: abs(p.cache.analysis) },
    album: { ...p.album, coverArt: p.album.coverArt ? abs(p.album.coverArt) : null },
    settings: { ...DEFAULT_SETTINGS, ...p.settings },
    suggestions: p.suggestions ?? [],
  };
  validateMarkers(project.markers, project.source);
  return project;
}
