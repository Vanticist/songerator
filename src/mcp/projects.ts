/**
 * Finding albums for the AI, and choosing where an operation runs: on the live Session when
 * the app has the album open (so edits show at once and join its undo history), else on a
 * Session opened from the file for that one call (saved afterwards if it changed).
 *
 * A project id is the album file's path (.sgtr, or an old *.csproj.json). An album open in
 * the app that has not been saved yet has the id OPEN_ID.
 */
import { readdir, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { isAlbumFile, LEGACY_EXT } from '../core/albumFile.js';
import { samePath } from '../core/paths.js';
import { Session } from '../core/session.js';

/** The id of the album open in the app while it has no file yet. */
export const OPEN_ID = 'open';

export interface ProjectSources {
  projectsRoot: () => string;
  /** The recordings library's folder (library.ts). */
  libraryRoot: () => string;
  /** The project open in the app, if any. */
  openSession?: () => Session | null;
  /** Recently opened album files, newest first. */
  recent?: () => string[];
}

/** The name list_projects shows: the album file's name without its extension. */
export const nameOf = (path: string | null) => {
  if (!path) return 'Untitled album';
  const b = basename(path);
  return b.toLowerCase().endsWith(LEGACY_EXT) ? b.slice(0, -LEGACY_EXT.length) : basename(b, extname(b));
};

async function findAlbumFiles(root: string, depth = 2): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, d: number) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isFile() && isAlbumFile(e.name)) out.push(p);
      else if (e.isDirectory() && d > 0 && !e.name.startsWith('.') && e.name !== 'cache') await walk(p, d - 1);
    }
  };
  await walk(root, depth);
  return out;
}

export class ProjectAccess {
  constructor(private readonly sources: ProjectSources) {}

  /** The album open in the app (a recording only being listened to is not one), or null. */
  private openAlbum(): Session | null {
    const s = this.sources.openSession?.() ?? null;
    return s?.isAlbum ? s : null;
  }

  /** Id of the album open in the app, or null. */
  openId(): string | null {
    const s = this.openAlbum();
    return s ? (s.state.projectPath ?? OPEN_ID) : null;
  }

  /** The open album first, then recent ones, then those under the projects folder; no duplicates. */
  async allFiles(): Promise<string[]> {
    const open = this.openId();
    const files = [...(open ? [open] : []), ...(this.sources.recent?.() ?? []), ...(await findAlbumFiles(this.sources.projectsRoot()))];
    const seen: string[] = [];
    for (const f of files) if (!seen.some((x) => samePath(x, f))) seen.push(f);
    return seen;
  }

  /** A project id is the album file's path; a name (as list_projects gives it) also works. */
  async resolve(projectId: string): Promise<string> {
    if (!projectId) throw new Error('projectId is required; call list_projects to get one');
    if (projectId === OPEN_ID) {
      if (this.openId() === OPEN_ID) return OPEN_ID;
      throw new Error('No unsaved album is open in Songerator; call list_projects');
    }
    if (isAlbumFile(projectId)) {
      const p = resolve(projectId);
      try {
        await stat(p);
        return p;
      } catch {
        throw new Error(`No album file at ${projectId}`);
      }
    }
    const matches = (await this.allFiles()).filter((f) => nameOf(f === OPEN_ID ? null : f).toLowerCase() === projectId.toLowerCase());
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) throw new Error(`Several albums are named "${projectId}"; use the projectId (path) from list_projects`);
    throw new Error(`No album "${projectId}"; call list_projects to see the albums`);
  }

  /** Run `fn` on the album's Session; `live` tells whether it is the one open in the app. */
  async with<T>(projectId: string, fn: (s: Session, live: boolean) => Promise<T> | T): Promise<T> {
    const path = await this.resolve(projectId);
    const open = this.openAlbum();
    if (open && (path === OPEN_ID || (open.state.projectPath && samePath(open.state.projectPath, path)))) return fn(open, true);
    if (path === OPEN_ID) throw new Error('The unsaved album is no longer open');
    const s = await Session.openProject(path, { library: this.sources.libraryRoot(), keepLegacyPath: true });
    try {
      const out = await fn(s, false);
      // Nobody is there to press Save: an AI edit to a closed album is saved at once.
      if (s.dirty) await s.save();
      return out;
    } finally {
      await s.close();
    }
  }
}
