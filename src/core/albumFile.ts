/**
 * The album file (.sgtr): the user's work on a recording and nothing that can be worked out
 * again. Small JSON: which recording (path, SHA-256, library fingerprint, format), album
 * details with the cover image embedded, markers, suggestions and settings. Everything derived
 * from the audio lives in the library (library.ts), found by the fingerprint.
 *
 * Projects from before .sgtr (*.csproj.json, project.ts) still open; they are saved as .sgtr.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { DEFAULT_SETTINGS, validateMarkers, type AlbumInfo, type Project, type SourceInfo } from './model.js';
import { loadProject } from './project.js';

export const ALBUM_EXT = '.sgtr';
export const LEGACY_EXT = '.csproj.json';

export const isLegacyProject = (path: string) => path.toLowerCase().endsWith(LEGACY_EXT);
/** An album file Songerator opens: .sgtr, or a project from before it. */
export const isAlbumFile = (path: string) => path.toLowerCase().endsWith(ALBUM_EXT) || isLegacyProject(path);

/** `path` with the .sgtr extension (replacing .csproj.json). */
export function withAlbumExt(path: string): string {
  if (isLegacyProject(path)) return path.slice(0, -LEGACY_EXT.length) + ALBUM_EXT;
  return path.toLowerCase().endsWith(ALBUM_EXT) ? path : path + ALBUM_EXT;
}

interface Cover {
  type: 'image/jpeg' | 'image/png';
  /** Base64. */
  data: string;
}

export interface AlbumFile {
  format: 'songerator-album';
  version: 2;
  recording: SourceInfo & { fingerprint: string };
  album: Omit<AlbumInfo, 'coverArt'> & { cover: Cover | null };
  markers: Project['markers'];
  suggestions: Project['suggestions'];
  settings: Project['settings'];
  /** Only in crash-recovery copies: where the album was saved, if it was. */
  recovery?: { path: string | null; at: number };
}

/** The album file's content for a project (the cover read from disk and embedded). */
export async function toAlbumFile(project: Project, fingerprint: string): Promise<AlbumFile> {
  const { coverArt, ...album } = project.album;
  let cover: Cover | null = null;
  if (coverArt) {
    const data = await readFile(coverArt).catch(() => null);
    if (data) cover = { type: extname(coverArt).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg', data: data.toString('base64') };
  }
  return {
    format: 'songerator-album',
    version: 2,
    recording: { ...project.source, fingerprint },
    album: { ...album, cover },
    markers: project.markers,
    suggestions: project.suggestions,
    settings: project.settings,
  };
}

/** Write atomically, so a crash mid-save never leaves half a file. */
export async function writeAlbumFile(path: string, file: AlbumFile): Promise<void> {
  const tmp = `${path}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(tmp, JSON.stringify(file, null, 2) + '\n', 'utf8');
  await rename(tmp, path);
}

export async function readAlbumFile(path: string): Promise<AlbumFile> {
  let f: AlbumFile;
  try {
    f = JSON.parse(await readFile(path, 'utf8')) as AlbumFile;
  } catch (e) {
    throw new Error(`Not a Songerator album: ${path} (${e instanceof Error ? e.message : String(e)})`, { cause: e });
  }
  if (f.format !== 'songerator-album') throw new Error(`Not a Songerator album: ${path}`);
  if (f.version !== 2) throw new Error(`This album was made by a newer Songerator (format ${String(f.version)}); update Songerator to open it`);
  return f;
}

/**
 * The project in an album file. The embedded cover is written to `coverDir` (named by its
 * content, so it is written once) because ffmpeg and the UI need a file.
 */
export async function projectFromAlbumFile(f: AlbumFile, cache: Project['cache'], coverDir: string): Promise<Project> {
  const { cover, ...album } = f.album;
  let coverArt: string | null = null;
  if (cover) {
    const bytes = Buffer.from(cover.data, 'base64');
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    coverArt = join(coverDir, `cover-${hash}${cover.type === 'image/png' ? '.png' : '.jpg'}`);
    if (!(await stat(coverArt).catch(() => null))) {
      await mkdir(coverDir, { recursive: true });
      await writeFile(coverArt, bytes);
    }
  }
  const { fingerprint: _fp, ...source } = f.recording;
  const project: Project = {
    version: 1,
    source,
    cache,
    album: { ...album, coverArt },
    markers: f.markers,
    suggestions: f.suggestions ?? [],
    settings: { ...DEFAULT_SETTINGS, ...f.settings },
  };
  validateMarkers(project.markers, project.source);
  return project;
}

/** A project from before .sgtr, as an album file (its fingerprint is worked out by the caller). */
export async function legacyAlbum(path: string): Promise<{ project: Project; cacheDir: string }> {
  const project = await loadProject(resolve(path));
  return { project, cacheDir: resolve(project.cache.peaks, '..') };
}
