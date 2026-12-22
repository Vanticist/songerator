/**
 * An open recording or album: the one place where edits happen (UI and MCP server alike), with
 * a shared undo history. An album is saved when the user saves it (milestone 13; store.ts keeps
 * crash-recovery copies). No Electron imports.
 *
 * Session itself only keeps the project's history, tells listeners about changes, and opens and
 * closes projects. Each kind of edit is a separate class in ./session/, given an EditContext:
 *
 *   session.markers      add, move, nudge, remove, name markers
 *   session.album        album details, cover, album + track metadata together
 *   session.suggestions  split suggestions from the detector or an AI
 *   session.imports      markers from tracklists, CUE sheets, Audacity labels
 *   session.lyrics       transcript and titles from it
 *   session.analysis     the cached loudness analysis
 *   session.audio        raw samples for the waveform
 */
import { EventEmitter } from 'node:events';
import { access } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { isAlbumFile, isLegacyProject, legacyAlbum, projectFromAlbumFile, readAlbumFile, withAlbumExt } from './albumFile.js';
import { History } from './history.js';
import { fingerprint, Library } from './library.js';
import { openSource, prepareCache, type OpenProgress } from './open.js';
import type { Peaks } from './peaks.js';
import type { AlbumInfo, Project, ProjectSettings } from './project.js';
import { AlbumEdits } from './session/album.js';
import { AnalysisCache } from './session/analysis.js';
import { AudioReader } from './session/audio.js';
import type { EditContext } from './session/context.js';
import { MarkerImport } from './session/imports.js';
import { CatalogueEdits } from './session/catalogue.js';
import { JamFeature } from './session/jam.js';
import { StemsFeature } from './session/stems.js';
import { LyricsFeature } from './session/lyrics.js';
import { MarkerEdits } from './session/markers.js';
import type { SessionState } from './session/state.js';
import { ProjectStore } from './session/store.js';
import { SuggestionEdits } from './session/suggestions.js';
import type { WavInfo } from './wav.js';

export type { SessionState } from './session/state.js';
export type { TrackFields } from './session/markers.js';
export type { AlbumFields } from './session/album.js';
export type { ImportOptions } from './session/imports.js';
export type { Proposal, SkippedProposal } from './session/suggestions.js';
export { RECOVERY_INTERVAL_MS } from './session/store.js';
export { ALBUM_EXT, isAlbumFile } from './albumFile.js';

export interface OpenOptions {
  /** The recordings library (or its folder), where everything worked out from audio is kept. */
  library: Library | string;
  onProgress?: (p: OpenProgress) => void;
  /** Folder for crash-recovery copies of unsaved albums; none when omitted. */
  recoveryDir?: string | null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

const libraryOf = (l: Library | string) => (typeof l === 'string' ? new Library(l) : l);

export class Session extends EventEmitter<{ change: [SessionState] }> implements EditContext {
  private readonly history: History<Project>;
  private readonly store: ProjectStore;
  private revision = 0;

  readonly markers: MarkerEdits;
  readonly album: AlbumEdits;
  readonly analysis: AnalysisCache;
  readonly suggestions: SuggestionEdits;
  readonly imports: MarkerImport;
  readonly lyrics: LyricsFeature;
  readonly jam: JamFeature;
  readonly catalogue: CatalogueEdits;
  readonly stems: StemsFeature;
  readonly audio: AudioReader;

  /** An album (Make an album, or opened from a .sgtr), not just a recording being listened to. */
  private album_: boolean;
  /** Where Save As suggests saving an album that has no file yet. */
  private suggestedPath: string | null;

  private constructor(
    project: Project,
    readonly wav: WavInfo,
    readonly peaks: Peaks,
    /** The recording's library fingerprint and its folder there. */
    readonly fingerprint: string,
    readonly library: Library,
    opts: { path: string | null; suggestedPath: string | null; album: boolean; saved: Project | null; recoveryDir: string | null },
  ) {
    super();
    this.history = new History(project);
    this.album_ = opts.album;
    this.suggestedPath = opts.suggestedPath;
    this.store = new ProjectStore(() => this.project, { path: opts.path, fingerprint, recoveryDir: opts.recoveryDir, saved: opts.saved });
    this.markers = new MarkerEdits(this);
    this.album = new AlbumEdits(this);
    this.analysis = new AnalysisCache(wav, () => this.project);
    this.suggestions = new SuggestionEdits(this, this.analysis);
    this.imports = new MarkerImport(this);
    this.lyrics = new LyricsFeature(this, this.album);
    this.jam = new JamFeature(this);
    this.catalogue = new CatalogueEdits(this);
    this.stems = new StemsFeature(this);
    this.audio = new AudioReader(wav);
  }

  // ---- opening --------------------------------------------------------------------------

  /**
   * Open a recording to listen to (milestone 13): nothing to name or save. What is worked out
   * from it is kept in the library under its fingerprint. When an album was already made of
   * it, the album's song names and details are shown (read-only until Make an album).
   */
  static async openRecording(sourcePath: string, opts: OpenOptions & { album?: Partial<AlbumInfo> }): Promise<Session> {
    const source = resolve(sourcePath);
    const library = libraryOf(opts.library);
    const fp = await fingerprint(source);
    const opened = await openSource(source, library.dirFor(fp), opts.album, opts.onProgress, fp);
    await library.note(fp, { path: source });
    let project = opened.project;
    const known = (await library.albumsFor(fp))[0];
    if (known) {
      const f = await readAlbumFile(known).catch(() => null);
      if (f && f.recording.totalSamples === project.source.totalSamples) {
        const fromAlbum = await projectFromAlbumFile(f, project.cache, library.dirFor(fp)).catch(() => null);
        if (fromAlbum) project = { ...project, album: fromAlbum.album, markers: fromAlbum.markers };
      }
    }
    const suggestedPath = withAlbumExt(resolve(dirname(source), basename(source, extname(source))));
    const session = new Session(project, opened.wav, opened.peaks, fp, library, {
      path: null,
      suggestedPath,
      album: false,
      saved: project,
      recoveryDir: opts.recoveryDir ?? null,
    });
    return session;
  }

  /**
   * Open an album: a .sgtr, or a project from before it (*.csproj.json). A legacy project's
   * cache folder moves into the library; the album is then saved as .sgtr, next to the old
   * file, unless `keepLegacyPath` (the MCP server editing it in place).
   */
  static async openProject(projectPath: string, opts: OpenOptions & { keepLegacyPath?: boolean }): Promise<Session> {
    const path = resolve(projectPath);
    const library = libraryOf(opts.library);
    const legacy = isLegacyProject(path);
    let project: Project;
    let fp: string;
    let recoveredFrom: string | null | undefined;
    if (legacy) {
      const old = await legacyAlbum(path);
      project = old.project;
      if (!(await exists(project.source.path))) throw new Error(`Recording not found: ${project.source.path}`);
      fp = await fingerprint(project.source.path);
      await library.adoptLegacyCache(old.cacheDir, fp);
    } else {
      const f = await readAlbumFile(path);
      fp = f.recording.fingerprint;
      recoveredFrom = f.recovery?.path;
      project = await projectFromAlbumFile(f, { wav: '', peaks: '', analysis: '' }, library.dirFor(fp));
      // A moved recording: look for another copy the library has seen.
      if (!(await exists(project.source.path))) {
        const found = await library.findRecording(fp);
        if (!found) throw new Error(`Recording not found: ${project.source.path}`);
        project = { ...project, source: { ...project.source, path: found } };
      }
    }
    const c = await prepareCache(project.source.path, library.dirFor(fp), opts.onProgress, fp);
    if (project.source.sha256 && c.sha256 !== project.source.sha256) {
      throw new Error(`The recording has changed since this album was made: ${project.source.path}`);
    }
    if (c.wav.totalSamples !== project.source.totalSamples) {
      throw new Error('The decoded recording no longer matches the album (sample count differs)');
    }
    project = { ...project, cache: c.cache };
    await library.note(fp, { path: project.source.path, ...(legacy || recoveredFrom !== undefined ? {} : { album: path }) });

    // A crash-recovery copy reopens as the album it was (its file, if it had one), unsaved.
    const recovered = recoveredFrom !== undefined;
    const filePath = recovered ? (recoveredFrom ?? null) : legacy && !opts.keepLegacyPath ? null : path;
    const session = new Session(project, c.wav, c.peaks, fp, library, {
      path: filePath,
      suggestedPath: legacy ? withAlbumExt(path) : (filePath ?? withAlbumExt(project.source.path.replace(/\.[^.\\/]+$/, ''))),
      album: true,
      saved: recovered ? null : project,
      recoveryDir: opts.recoveryDir ?? null,
    });
    if (!recovered) session.store.savedAt = Date.now();
    return session;
  }

  /** A recording opens to listen to; an album file opens as an album. */
  static async open(path: string, opts: OpenOptions): Promise<Session> {
    return isAlbumFile(path) ? Session.openProject(path, opts) : Session.openRecording(path, opts);
  }

  /**
   * Make an album of the recording being listened to (milestone 13): name it (at least a title
   * or an artist), and it becomes an untitled album with unsaved work.
   */
  makeAlbum(fields: Partial<AlbumInfo>): SessionState {
    if (this.album_) return this.state;
    this.album_ = true;
    this.store.markDirty();
    const named = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== '')) as Partial<AlbumInfo>;
    if (Object.keys(named).length) this.history.replace({ ...this.project, album: { ...this.project.album, ...named } });
    return this.changed();
  }

  // ---- state ----------------------------------------------------------------------------

  get project(): Project {
    return this.history.state;
  }

  /** The recording's library folder (cover art copies live here too). */
  get dataDir(): string {
    return this.library.dirFor(this.fingerprint);
  }

  get isAlbum(): boolean {
    return this.album_;
  }

  /** Unsaved work on an album (a recording opened to listen to never has any). */
  get dirty(): boolean {
    return this.album_ && this.store.dirty;
  }

  get state(): SessionState {
    return {
      projectPath: this.store.path,
      suggestedPath: this.store.path ?? this.suggestedPath,
      isAlbum: this.album_,
      dirty: this.dirty,
      fingerprint: this.fingerprint,
      project: this.project,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      undoLabel: this.history.undoLabel,
      redoLabel: this.history.redoLabel,
      savedAt: this.store.savedAt,
      saveError: this.store.saveError,
      revision: this.revision,
    };
  }

  /** EditContext: one undo step. */
  commit(next: Project, label: string): SessionState {
    if (next === this.project) return this.state;
    this.history.push(next, label);
    return this.changed();
  }

  /** Settings are preferences, not edits: they are not undone. */
  setSettings(fields: Partial<ProjectSettings>): SessionState {
    this.history.replace({ ...this.project, settings: { ...this.project.settings, ...fields } });
    return this.changed();
  }

  undo(): SessionState {
    return this.step(() => this.history.undo());
  }

  redo(): SessionState {
    return this.step(() => this.history.redo());
  }

  /** Undo and redo restore edits but keep the current settings (read before moving). */
  private step(move: () => Project | null | undefined): SessionState {
    const settings = this.project.settings;
    const restored = move();
    if (!restored) return this.state;
    this.history.replace({ ...restored, settings });
    return this.changed();
  }

  private changed(): SessionState {
    this.revision++;
    const s = this.state;
    this.emit('change', s);
    return s;
  }

  // ---- saving and closing ---------------------------------------------------------------

  /** Save the album to its file; throws when it has none yet (use saveAs). */
  async save(): Promise<SessionState> {
    if (!this.album_) throw new Error('Nothing to save: make an album first');
    await this.store.save();
    await this.library.note(this.fingerprint, { album: this.store.path! });
    return this.changed();
  }

  /** Save the album as a .sgtr at `path` (the extension is added); it becomes the album's file. */
  async saveAs(path: string): Promise<SessionState> {
    if (!this.album_) throw new Error('Nothing to save: make an album first');
    await this.store.saveAs(path);
    await this.library.note(this.fingerprint, { album: this.store.path! });
    return this.changed();
  }

  /** Keep a crash-recovery copy now (normally every 30 s while there is unsaved work). */
  writeRecovery(): Promise<void> {
    return this.album_ ? this.store.writeRecovery() : Promise.resolve();
  }

  /** Close without saving (ask the user first when `dirty`). */
  async close(): Promise<void> {
    await this.store.close();
    this.removeAllListeners();
  }
}
