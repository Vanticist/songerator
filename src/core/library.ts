/**
 * The recordings library: everything Songerator works out from a recording (decoded audio,
 * waveform, loudness, transcript, chords, stems, imported cover art), filed by the recording's
 * fingerprint, so any copy of the file finds it again. None of it is the user's work: it can all
 * be deleted and is rebuilt when needed. The user's work is the album file (.sgtr, albumFile.ts).
 *
 *   <root>/index.json            recordings: name, where copies were seen, album files made of it
 *   <root>/<fingerprint>/        one recording's cache (see open.ts, transcript, jam, stems)
 */
import { createHash } from 'node:crypto';
import { open, readdir, readFile, rename, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { samePath } from './paths.js';

/** Bytes read from each end of the file for the fingerprint. */
const ENDS = 4 << 20;

/**
 * A quick fingerprint of a file's content: its size and its first and last 4 MB. Copies of a
 * recording share it, whatever their name, folder or modified time; reading 8 MB keeps it fast
 * for multi-gigabyte files. (The full SHA-256 is still computed once and kept in the album.)
 */
export async function fingerprint(path: string): Promise<string> {
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    const hash = createHash('sha256').update(`${size}:`);
    const head = Buffer.alloc(Math.min(ENDS, size));
    await fh.read(head, 0, head.length, 0);
    hash.update(head);
    const tailLen = Math.min(ENDS, size - head.length);
    if (tailLen > 0) {
      const tail = Buffer.alloc(tailLen);
      await fh.read(tail, 0, tailLen, size - tailLen);
      hash.update(tail);
    }
    return hash.digest('hex').slice(0, 32);
  } finally {
    await fh.close();
  }
}

export interface RecordingEntry {
  /** A name to show, from the file name it was first opened as. */
  name: string;
  /** Where copies of it were opened from, newest first. */
  paths: string[];
  /** Album files (.sgtr) made from it, newest first. */
  albums: string[];
  lastOpened: number;
}

interface Index {
  version: 1;
  recordings: Record<string, RecordingEntry>;
}

const MAX_PATHS = 10;

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function folderSize(dir: string): Promise<number> {
  let n = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) n += await folderSize(p);
    else n += (await stat(p).catch(() => ({ size: 0 }))).size;
  }
  return n;
}

export class Library {
  /** Index writes are serialised within this process. */
  private writing: Promise<unknown> = Promise.resolve();

  constructor(readonly root: string) {}

  /** The folder for a recording's cache. */
  dirFor(fp: string): string {
    return join(this.root, fp);
  }

  private async read(): Promise<Index> {
    try {
      const i = JSON.parse(await readFile(join(this.root, 'index.json'), 'utf8')) as Index;
      if (i.version === 1 && i.recordings) return i;
    } catch {
      /* missing or damaged: start a new one */
    }
    return { version: 1, recordings: {} };
  }

  private update(fn: (i: Index) => void): Promise<void> {
    const next = this.writing.then(async () => {
      const i = await this.read();
      fn(i);
      await mkdir(this.root, { recursive: true });
      const file = join(this.root, 'index.json');
      await writeFile(`${file}.tmp`, JSON.stringify(i, null, 1), 'utf8');
      await rename(`${file}.tmp`, file);
    });
    this.writing = next.catch(() => undefined);
    return next;
  }

  async entry(fp: string): Promise<RecordingEntry | null> {
    return (await this.read()).recordings[fp] ?? null;
  }

  /** Remember that the recording was opened from `path`, and/or that `album` was saved from it. */
  note(fp: string, seen: { path?: string; album?: string }): Promise<void> {
    return this.update((i) => {
      const e = (i.recordings[fp] ??= { name: '', paths: [], albums: [], lastOpened: 0 });
      const front = (list: string[], p: string) => [p, ...list.filter((x) => !samePath(x, p))].slice(0, MAX_PATHS);
      if (seen.path) {
        e.paths = front(e.paths, seen.path);
        e.name ||= basename(seen.path, extname(seen.path));
      }
      if (seen.album) e.albums = front(e.albums, seen.album);
      e.lastOpened = Date.now();
    });
  }

  /** Album files made from this recording that still exist, newest first. */
  async albumsFor(fp: string): Promise<string[]> {
    const albums = (await this.entry(fp))?.albums ?? [];
    const out: string[] = [];
    for (const a of albums) if (await exists(a)) out.push(a);
    return out;
  }

  /** A copy of the recording that still exists (for an album whose recording was moved). */
  async findRecording(fp: string): Promise<string | null> {
    for (const p of (await this.entry(fp))?.paths ?? []) {
      if ((await exists(p)) && (await fingerprint(p).catch(() => null)) === fp) return p;
    }
    return null;
  }

  /** Disk space used by cached data, and how many recordings have some. */
  async usage(): Promise<{ bytes: number; recordings: number }> {
    let bytes = 0;
    let recordings = 0;
    for (const e of await readdir(this.root, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory()) continue;
      recordings++;
      bytes += await folderSize(join(this.root, e.name));
    }
    return { bytes, recordings };
  }

  /**
   * Delete cached data of every recording except those in `keep` (e.g. the open one). The
   * index stays: it is small and still finds recordings and their albums.
   */
  async clear(keep: string[] = []): Promise<number> {
    let freed = 0;
    for (const e of await readdir(this.root, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || keep.includes(e.name)) continue;
      const dir = join(this.root, e.name);
      freed += await folderSize(dir);
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
    return freed;
  }

  /**
   * Move an old project's cache folder (Songerator before .sgtr kept one next to each project)
   * into the library, so its transcript, chords and stems are not worked out again. Only when
   * the library has nothing for the recording yet; a failed move just means a rebuild.
   */
  async adoptLegacyCache(oldCacheDir: string, fp: string): Promise<void> {
    const dir = this.dirFor(fp);
    if ((await exists(dir)) || !(await exists(join(oldCacheDir, 'source.stamp.json')))) return;
    await mkdir(this.root, { recursive: true });
    await rename(oldCacheDir, dir).catch(() => undefined);
  }
}
