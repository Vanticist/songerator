/**
 * Saving an album (milestone 13). Nothing is written until the user saves: an album starts
 * untitled, Save writes its .sgtr (Save As chooses where), and `dirty` tells whether there is
 * unsaved work. A hidden copy is kept every 30 s in the recovery folder while there is unsaved
 * work, and deleted on save or a clean close, so only a crash leaves one behind.
 *
 * Projects from before .sgtr can be written back in their own format (keepLegacy), which the
 * MCP server uses when it edits an old project file while the app is closed.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isLegacyProject, toAlbumFile, withAlbumExt, writeAlbumFile } from '../albumFile.js';
import { saveProject, type Project } from '../project.js';

export const RECOVERY_INTERVAL_MS = 30_000;

/** What decides whether the album has unsaved changes. */
function content(p: Project): string {
  return JSON.stringify([p.source.path, p.album, p.markers, p.suggestions, p.settings]);
}

export interface StoreOptions {
  /** Where the album is saved; null while untitled. */
  path: string | null;
  fingerprint: string;
  /** Folder for crash-recovery copies; null for none (tests, the MCP server). */
  recoveryDir: string | null;
  /** The project as it is on disk; null when it has never been saved. */
  saved: Project | null;
}

export class ProjectStore {
  savedAt: number | null = null;
  saveError: string | null = null;
  private path_: string | null;
  private savedContent: string | null;
  private saving: Promise<void> = Promise.resolve();
  private readonly recoveryFile: string | null;
  private recoveredContent: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly current: () => Project,
    private readonly opts: StoreOptions,
  ) {
    this.path_ = opts.path;
    this.savedContent = opts.saved ? content(opts.saved) : null;
    this.recoveryFile = opts.recoveryDir ? join(opts.recoveryDir, `${opts.fingerprint}-${randomUUID().slice(0, 8)}.sgtr`) : null;
    if (this.recoveryFile) {
      this.timer = setInterval(() => void this.writeRecovery(), RECOVERY_INTERVAL_MS);
      this.timer.unref?.();
    }
  }

  get path(): string | null {
    return this.path_;
  }

  /** Unsaved work: changed since the last save, or never saved. */
  get dirty(): boolean {
    return this.savedContent !== content(this.current());
  }

  /** Treat the current state as saved (e.g. a Listen session's starting point). */
  markClean(): void {
    this.savedContent = content(this.current());
  }

  /** Treat the current state as unsaved (e.g. a new album, or a recovered one). */
  markDirty(): void {
    this.savedContent = null;
  }

  /** Save to the album's file. Throws if it has none yet: the caller asks where (Save As). */
  save(): Promise<void> {
    const path = this.path_;
    if (!path) return Promise.reject(new Error('This album has not been saved yet: choose where (Save As)'));
    return this.write(path);
  }

  /** Save to a new file; it becomes the album's file. Always .sgtr. */
  saveAs(path: string): Promise<void> {
    const target = resolve(withAlbumExt(path));
    return this.write(target).then(() => {
      this.path_ = target;
    });
  }

  private write(path: string): Promise<void> {
    const run = this.saving.then(async () => {
      const project = this.current();
      try {
        if (isLegacyProject(path)) await saveProject(project, path);
        else await writeAlbumFile(path, await toAlbumFile(project, this.opts.fingerprint));
        this.savedContent = content(project);
        this.savedAt = Date.now();
        this.saveError = null;
        await this.dropRecovery();
      } catch (e) {
        this.saveError = e instanceof Error ? e.message : String(e);
        throw e;
      }
    });
    this.saving = run.catch(() => undefined);
    return run;
  }

  /** Write the crash-recovery copy if there is unsaved work it does not have yet. */
  async writeRecovery(): Promise<void> {
    if (!this.recoveryFile || !this.dirty) return;
    const project = this.current();
    const c = content(project);
    if (c === this.recoveredContent) return;
    try {
      await mkdir(this.opts.recoveryDir!, { recursive: true });
      await writeAlbumFile(this.recoveryFile, { ...(await toAlbumFile(project, this.opts.fingerprint)), recovery: { path: this.path_, at: Date.now() } });
      this.recoveredContent = c;
    } catch {
      /* best effort */
    }
  }

  private async dropRecovery(): Promise<void> {
    this.recoveredContent = null;
    if (this.recoveryFile) await rm(this.recoveryFile, { force: true }).catch(() => undefined);
  }

  /** A clean close: stop the timer and remove the recovery copy (the user chose to save or not). */
  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.saving;
    await this.dropRecovery();
  }
}
