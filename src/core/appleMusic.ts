/**
 * Apple Music import on Windows (FR-13, spec §8): copy the album into Apple Music's
 * "Automatically Add to Music" folder, which Apple Music watches and imports from.
 * Nothing scripts Apple Music and nothing touches its library database.
 */
import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';

export const WATCH_FOLDER_NAME = 'Automatically Add to Music';
/**
 * Names Apple Music's watch folder has on Windows. A library carried over from iTunes keeps
 * "iTunes Media" and gets "Automatically Add to Apple Music"; a fresh one uses
 * "Apple Music\Media\Automatically Add to Music". The old "Automatically Add to iTunes"
 * folder is iTunes', which is not supported, so it is ignored.
 */
export const WATCH_FOLDER_NAMES = ['Automatically Add to Music', 'Automatically Add to Apple Music'];
const NOT_ADDED = 'Not Added';

export function defaultMusicDir(): string {
  return join(homedir(), 'Music');
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Find Apple Music watch folders (see WATCH_FOLDER_NAMES) under `root`: breadth-first,
 * depth-limited, folders only. On Windows pass the real Music folder, which OneDrive may move.
 */
export async function findWatchFolders(root = defaultMusicDir(), maxDepth = 4): Promise<string[]> {
  const found: string[] = [];
  let level = [root];
  for (let depth = 0; depth <= maxDepth && level.length; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.isSymbolicLink()) continue;
        const p = join(dir, e.name);
        if (WATCH_FOLDER_NAMES.some((n) => n.toLowerCase() === e.name.toLowerCase())) found.push(p);
        else next.push(p);
      }
    }
    level = next;
  }
  return found;
}

/** Whether Apple Music (AppleMusic.exe) is running. Always false off Windows. */
export function isAppleMusicRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq AppleMusic.exe', '/NH', '/FO', 'CSV'], { windowsHide: true }, (err, stdout) => {
      resolve(!err && /AppleMusic\.exe/i.test(stdout));
    });
  });
}

export type ImportStatus = 'imported' | 'partial' | 'rejected' | 'waiting' | 'pending';

export interface ImportResult {
  status: ImportStatus;
  /** Files Apple Music took. */
  added: string[];
  /** Files Apple Music moved to "Not Added", with the likely cause. */
  rejected: { file: string; reason: string }[];
  /** Files still in the watch folder when we stopped watching. */
  waiting: string[];
  appleMusicRunning: boolean;
  /** One line for the user. */
  message: string;
}

/** A name not already used in `dir`: "01 Intro.m4a", then "01 Intro (2).m4a", … */
async function uniqueName(dir: string, name: string): Promise<string> {
  const ext = extname(name);
  const stem = basename(name, ext);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    if (!(await exists(join(dir, candidate))) && !(await exists(join(dir, NOT_ADDED, candidate)))) return candidate;
  }
}

export interface ImportOptions {
  /** How long to watch for Apple Music to take the files (spec: 30 s). */
  timeoutMs?: number;
  pollMs?: number;
  /** Injected for tests. */
  isRunning?: () => Promise<boolean>;
  onProgress?: (e: { copied: number; resolved: number; total: number }) => void;
}

/**
 * Copy (never move) `files` into the watch folder and watch what Apple Music does with them.
 * Each file is first copied to a staging folder next to the watch folder and then renamed in,
 * so Apple Music never sees a half-written file.
 */
export async function importToAppleMusic(files: string[], watchFolder: string, opts: ImportOptions = {}): Promise<ImportResult> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const pollMs = opts.pollMs ?? 500;
  if (!(await exists(watchFolder))) throw new Error(`Apple Music's watch folder does not exist: ${watchFolder}`);
  const running = await (opts.isRunning ?? isAppleMusicRunning)();

  const staging = join(dirname(watchFolder), '.songerator-staging');
  await mkdir(staging, { recursive: true });
  const placed: { source: string; name: string }[] = [];
  try {
    for (const file of files) {
      const name = await uniqueName(watchFolder, basename(file));
      const staged = join(staging, name);
      await copyFile(file, staged);
      await rename(staged, join(watchFolder, name));
      placed.push({ source: file, name });
      opts.onProgress?.({ copied: placed.length, resolved: 0, total: files.length });
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

  const notAddedDirs = [join(watchFolder, NOT_ADDED), join(dirname(watchFolder), NOT_ADDED)];
  const added: string[] = [];
  const rejected: ImportResult['rejected'] = [];
  let pending = [...placed];

  const check = async () => {
    const still: typeof pending = [];
    for (const p of pending) {
      if (await exists(join(watchFolder, p.name))) {
        still.push(p);
        continue;
      }
      let wasRejected = false;
      for (const d of notAddedDirs) if (await exists(join(d, p.name))) wasRejected = true;
      if (wasRejected) {
        rejected.push({ file: p.source, reason: 'Apple Music could not add it (the file may be damaged, or its format is not supported)' });
      } else added.push(p.source);
    }
    pending = still;
    opts.onProgress?.({ copied: placed.length, resolved: placed.length - pending.length, total: placed.length });
  };

  if (running) {
    const deadline = Date.now() + timeoutMs;
    while (pending.length && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, pollMs));
      await check();
    }
  } else {
    await check();
  }

  const waiting = pending.map((p) => p.source);
  let status: ImportStatus;
  let message: string;
  if (rejected.length && !added.length && !waiting.length) {
    status = 'rejected';
    message = `Apple Music rejected all ${rejected.length} files.`;
  } else if (rejected.length) {
    status = 'partial';
    message = `Apple Music added ${added.length} files and rejected ${rejected.length}.`;
  } else if (!waiting.length) {
    status = 'imported';
    message = `Added ${added.length} tracks to Apple Music.`;
  } else if (!running) {
    status = 'pending';
    message = 'Apple Music is not running: the album will appear the next time it opens.';
  } else {
    status = 'waiting';
    message = `Apple Music has not picked up ${waiting.length} of ${placed.length} files yet; they stay in its watch folder and should appear shortly.`;
  }
  return { status, added, rejected, waiting, appleMusicRunning: running, message };
}
