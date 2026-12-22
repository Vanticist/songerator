/** The contract between the renderer and the main process (exposed as window.api by the preload). */
import type { Marker, ProjectSettings } from '../core/project.js';
import type { SessionState } from '../core/session.js';
import type { OpenProgress } from '../core/open.js';
import type { AlbumInfo } from '../core/project.js';
import type { ImportResult } from '../core/appleMusic.js';
import type { SplitSuggestion, SuggestOptions } from '../core/analysis.js';
import type { MarkerFormat, ParseResult } from '../core/markersIO.js';
import type { LinkInfo } from '../core/linkImport.js';
import type { DownloadProgress, ToolId, ToolInfo } from '../core/tools.js';
import type { Transcript } from '../core/lyrics.js';
import type { JamAnalysis, JamStatus } from '../core/jam/types.js';
import type { StemsStatus, StemsTrack } from '../core/stems/types.js';
import type { RecordingCandidate } from '../core/catalogue/musicbrainz.js';
import type { SetlistQuery } from '../core/catalogue/setlistfm.js';
import type { RecordingLink, Setlist, SetlistMatch, SetlistRef } from '../core/catalogue/types.js';
import type { SongMatch } from '../core/identify.js';

export type { SongMatch };
export interface IdentifyRow {
  markerId: string;
  number: number;
  currentTitle: string;
  match: SongMatch | null;
  alternatives: SongMatch[];
}

export type { Transcript, JamAnalysis, JamStatus, StemsStatus, StemsTrack, RecordingCandidate, RecordingLink, Setlist, SetlistMatch, SetlistQuery, SetlistRef };
export interface TranscribeStatus {
  running: boolean;
  fraction: number;
  error?: string;
  done?: boolean;
}

export type { LinkInfo, DownloadProgress, ToolId, ToolInfo };
export type LinkResult<T> = ({ ok: true } & T) | { ok: false; error: string; needsTool?: ToolId; maybeOutdated?: boolean };

export type { SplitSuggestion, SuggestOptions, MarkerFormat, ParseResult };

export type { SessionState, OpenProgress, ImportResult };
export type { Marker, Project, ProjectSettings, MarkerOrigin, AlbumInfo } from '../core/project.js';

export interface PeaksPayload {
  blockSize: number;
  sampleRate: number;
  totalSamples: number;
  data: Int16Array;
}

export interface SamplesPayload {
  start: number;
  channels: Float32Array[];
}

/** Result of an edit: the new state, or a message the UI shows (e.g. "closer than 1 second"). */
export type EditResult = { ok: true; state: SessionState } | { ok: false; error: string; cancelled?: boolean };

/** An unsaved album left behind by a crash (milestone 13). */
export interface RecoveryItem {
  /** The recovery copy. */
  file: string;
  name: string;
  /** Where the album had been saved, or null if it never was. */
  savedPath: string | null;
  /** Epoch ms of the copy. */
  at: number;
}

export interface RecentAlbum {
  path: string;
  name: string;
  exists: boolean;
}

export type MarkerFields = Partial<Pick<Marker, 'title' | 'artist' | 'comment' | 'excluded'>>;

export interface ExportInfo {
  /** Parent folder; the album goes in <exportDir>/<Album Artist>/<Album Title>/. */
  exportDir: string;
  albumDir: string;
  tracks: { fileName: string; title: string; artist: string; samples: number }[];
  addToAppleMusic: boolean;
  /** Also export one continuous file with chapters + CUE (FR-14), into oneFileDir. */
  oneFile: boolean;
  oneFileFormat: 'm4a' | 'm4b';
  oneFileDir: string;
  /** The watch folder in use, or null when none was found or chosen. */
  watchFolder: string | null;
  /** Folders found when there was more than one candidate. */
  watchFolderCandidates: string[];
  /** Non-blocking hints, e.g. "No album title". */
  warnings: string[];
  /** Tracks that already exist in the album folder. */
  existing: number;
}

export interface ExportProgressEvent {
  phase: 'encoding' | 'verifying' | 'oneFile' | 'importing' | 'done';
  done: number;
  total: number;
  file?: string;
}

export type ExportOutcome =
  | {
      ok: true;
      albumDir: string;
      files: string[];
      verifiedSamples: number;
      seconds: number;
      /** Present when the one-file export was on. */
      oneFile?: { path: string; cuePath: string };
      /** Present when "Add to Apple Music" was on. */
      appleMusic?: ImportResult | { status: 'no-folder'; message: string };
    }
  | { ok: false; error: string; cancelled?: boolean };

export interface Api {
  /** Show the open dialog for a recording, an album file, or either; resolves to the path or null. */
  pickFile(kind?: 'recording' | 'album' | 'any'): Promise<string | null>;
  /**
   * Open a recording (to listen to) or an album file (.sgtr, or an old *.csproj.json), asking
   * first about unsaved work. With asAlbum a recording becomes an album at once. Progress
   * arrives via onProgress.
   */
  open(path: string, opts?: { asAlbum?: Partial<AlbumInfo> }): Promise<EditResult>;
  /** Close what is open, asking about unsaved work; false if the user cancelled. */
  close(): Promise<boolean>;
  /** Make an album of the recording being listened to, named with these details. */
  makeAlbum(fields: Partial<AlbumInfo>): Promise<EditResult>;
  /** Album files opened or saved lately, newest first. */
  getRecent(): Promise<RecentAlbum[]>;
  /** Unsaved albums left by a crash. */
  getRecovery(): Promise<RecoveryItem[]>;
  recover(file: string): Promise<EditResult>;
  discardRecovery(file: string): Promise<void>;
  /** Disk space used by what was worked out from recordings (decoded audio, stems…). */
  getLibraryUsage(): Promise<{ bytes: number; recordings: number }>;
  /** Delete it, except for the open recording's; returns the bytes freed. */
  clearLibrary(): Promise<number>;
  getState(): Promise<SessionState | null>;
  getPeaks(): Promise<PeaksPayload | null>;
  getSamples(start: number, count: number): Promise<SamplesPayload | null>;
  /** URL the <audio> element plays the cache WAV from. */
  getMediaUrl(): Promise<string | null>;

  addMarker(sample: number): Promise<EditResult & { markerId?: string }>;
  moveMarker(id: string, sample: number): Promise<EditResult>;
  nudgeMarker(id: string, deltaSamples: number): Promise<EditResult>;
  removeMarker(id: string): Promise<EditResult>;
  updateMarker(id: string, fields: MarkerFields): Promise<EditResult>;
  setSettings(fields: Partial<ProjectSettings>): Promise<EditResult>;
  undo(): Promise<EditResult>;
  redo(): Promise<EditResult>;
  save(): Promise<EditResult>;
  saveAs(): Promise<EditResult>;

  updateAlbum(fields: Partial<AlbumInfo>): Promise<EditResult>;
  /** Use an image file as cover art (copied into the project). */
  setCover(path: string): Promise<EditResult>;
  pickCover(): Promise<EditResult | null>;
  /** URL of the current cover image, or null. */
  getCoverUrl(): Promise<string | null>;

  getExportInfo(): Promise<ExportInfo | null>;
  setExportOptions(opts: {
    exportDir?: string;
    addToAppleMusic?: boolean;
    watchFolder?: string;
    oneFile?: boolean;
    oneFileFormat?: 'm4a' | 'm4b';
  }): Promise<void>;
  chooseExportDir(): Promise<string | null>;
  chooseWatchFolder(): Promise<string | null>;
  exportAlbum(): Promise<ExportOutcome>;
  openFolder(path: string): Promise<void>;
  onExportProgress(cb: (e: ExportProgressEvent) => void): () => void;

  /** Suggestions for these settings without changing anything (analyses the recording the first time). */
  previewSuggestions(opts: SuggestOptions): Promise<{ ok: true; suggestions: SplitSuggestion[] } | { ok: false; error: string }>;
  suggestSplits(opts: SuggestOptions): Promise<EditResult>;
  acceptSuggestion(sample: number, at?: number): Promise<EditResult & { markerId?: string }>;
  rejectSuggestion(sample: number): Promise<EditResult>;
  acceptAllSuggestions(): Promise<EditResult>;
  clearSuggestions(): Promise<EditResult>;
  onAnalysisProgress(cb: (fraction: number) => void): () => void;
  /** A notice when an AI client changed the open project through the MCP server. */
  onAiActivity(cb: (message: string) => void): () => void;

  /** Choose a CUE / Audacity labels / tracklist file and return its text. */
  pickMarkerFile(): Promise<{ name: string; text: string } | null>;
  importMarkers(
    parsed: Pick<ParseResult, 'markers' | 'album'>,
    opts: { mode: 'replace' | 'add'; applyAlbum: boolean },
  ): Promise<EditResult & { imported?: number; outside?: number }>;
  /** Save the markers as a CUE sheet, Audacity labels or a tracklist; resolves to the path or null. */
  exportMarkers(format: MarkerFormat): Promise<{ ok: true; path: string | null } | { ok: false; error: string }>;
  copyText(text: string): Promise<void>;

  /** Optional helper programs (yt-dlp, whisper.cpp, speech models), downloaded on first use. */
  toolStatus(): Promise<{ installed: Record<ToolId, boolean>; info: Record<ToolId, ToolInfo> }>;
  /** Download (or update) a tool, after the user agreed. */
  installTool(id: ToolId): Promise<{ ok: true } | { ok: false; error: string }>;
  onToolProgress(cb: (p: DownloadProgress) => void): () => void;
  cancelDownload(): Promise<void>;

  /** Read a link's details (title, chapters…) without downloading. */
  linkProbe(url: string): Promise<LinkResult<{ info: LinkInfo }>>;
  /** Download a link's audio into the Downloads folder; then open the file as usual. */
  linkDownload(url: string): Promise<LinkResult<{ audio: string; thumbnail: string | null }>>;
  onLinkProgress(cb: (fraction: number) => void): () => void;
  /** Fill the just-opened project from the link. */
  linkApply(info: LinkInfo, thumbnail: string | null, opts: { details: boolean; markers: boolean }): Promise<EditResult & { applied?: string[] }>;

  /** The open recording's transcript (possibly partial), or null. */
  getTranscript(): Promise<Transcript | null>;
  /** Start transcribing in the background; needsTools lists downloads the user must agree to first. */
  transcribe(opts: { model: 'base' | 'small'; language: string }): Promise<{ ok: true } | { ok: false; error: string; needsTools?: ToolId[] }>;
  cancelTranscribe(): Promise<void>;
  onTranscribeStatus(cb: (s: TranscribeStatus) => void): () => void;
  /** Fill untitled tracks with their most repeated sung line. */
  titlesFromLyrics(): Promise<EditResult & { filled?: number }>;
  /**
   * Recognise songs: search lrclib.net with phrases from each track's transcript and compare
   * lyrics. Changes nothing; the user reviews the rows and applies them.
   */
  identifySongs(): Promise<{ ok: true; rows: IdentifyRow[]; mainArtist: string | null } | { ok: false; error: string }>;
  onIdentifyProgress(cb: (p: { done: number; total: number }) => void): () => void;
  cancelIdentify(): Promise<void>;
  /** Apply reviewed titles (and optionally the album artist) as one undo step. */
  applySongTitles(titles: { id: string; title: string }[], albumArtist?: string): Promise<EditResult>;
  /** Search the web for a lyric line (opens the browser). */
  lookUpLyrics(line: string): Promise<void>;

  /** Jam mode: the beats, bars and chords found so far (possibly partial), or null. */
  getJam(): Promise<JamAnalysis | null>;
  /**
   * Work out beats and chords for the chosen tracks (marker ids) in the background; songs
   * already done are kept. needsTools lists models the user must agree to download.
   */
  analyseJam(trackIds: string[]): Promise<{ ok: true } | { ok: false; error: string; needsTools?: ToolId[] }>;
  cancelJam(): Promise<void>;
  /** "This is 1": count the bars of the song at `at` seconds from the beat nearest `t` (null resets). */
  setJamDownbeat(t: number | null, at: number): Promise<JamAnalysis | null>;
  onJamStatus(cb: (s: JamStatus) => void): () => void;
  /** Whether Jam mode may use a graphics card ('auto') or only the CPU. */
  getJamDevice(): Promise<'auto' | 'cpu'>;
  setJamDevice(device: 'auto' | 'cpu'): Promise<void>;

  /** Stems: the separated tracks and their size on disk. Play one at sg-media://stems/<trackId>. */
  getStems(): Promise<StemsTrack[]>;
  /** Separate these tracks (marker ids) into stems in the background; done ones are skipped. */
  separateStems(trackIds: string[]): Promise<{ ok: true } | { ok: false; error: string; needsTools?: ToolId[] }>;
  cancelStems(): Promise<void>;
  onStemsStatus(cb: (s: StemsStatus) => void): () => void;
  /** Delete the stems of these tracks, or of all (null). */
  deleteStems(trackIds: string[] | null): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Export each stem as ALAC, and with `mix` (gains in STEMS order) the current mix too. */
  exportStems(trackIds: string[], mix: number[] | null): Promise<{ ok: true; folder: string; files: number } | { ok: false; error: string }>;

  /** Catalogue: search MusicBrainz for recordings of a song (sends the title and artist). */
  searchRecordings(title: string, artist: string): Promise<{ ok: true; candidates: RecordingCandidate[] } | { ok: false; error: string }>;
  /** Link a track to a recording; with useNames, also take its title and artist (undoable). */
  linkRecording(markerId: string, link: RecordingLink, useNames: boolean): Promise<EditResult>;
  unlinkRecording(markerId: string): Promise<EditResult>;
  /** Whether the user has entered a setlist.fm API key. */
  hasSetlistKey(): Promise<boolean>;
  setSetlistKey(key: string | null): Promise<void>;
  /** Search setlist.fm for shows (sends the artist and the date/year/city typed). */
  searchSetlists(q: SetlistQuery): Promise<{ ok: true; setlists: Setlist[]; total: number } | { ok: false; error: string; needsKey?: boolean }>;
  /** Match a show's setlist to the tracks, in order (offline). */
  matchSetlist(setlist: Setlist): Promise<SetlistMatch[]>;
  /** Link the show and apply the reviewed titles as one undo step. */
  applySetlist(ref: SetlistRef, titles: { id: string; title: string }[]): Promise<EditResult>;
  unlinkSetlist(): Promise<EditResult>;
  /** Open a setlist.fm or MusicBrainz page in the browser. */
  openCatalogue(url: string): Promise<void>;

  /** Path of a dropped file (Electron no longer exposes File.path). */
  pathForFile(file: File): string;

  onState(cb: (s: SessionState | null) => void): () => void;
  onProgress(cb: (p: OpenProgress) => void): () => void;
  /** Menu commands (open, save, …) routed to the renderer. */
  onCommand(cb: (command: MenuCommand) => void): () => void;
  /** A file to open from outside: the command line, or a second start (double-clicked album). */
  onOpenFile(cb: (path: string) => void): () => void;
}

export type MenuCommand =
  | 'open'
  | 'openAlbum'
  | 'home'
  | 'openLink'
  | 'lyrics'
  | 'jam'
  | 'stems'
  | 'catalogue'
  | 'save'
  | 'saveAs'
  | 'undo'
  | 'redo'
  | 'export'
  | 'markers'
  | 'suggest';

export const IPC = {
  pickFile: 'sg:pickFile',
  open: 'sg:open',
  close: 'sg:close',
  makeAlbum: 'sg:makeAlbum',
  getRecent: 'sg:getRecent',
  getRecovery: 'sg:getRecovery',
  recover: 'sg:recover',
  discardRecovery: 'sg:discardRecovery',
  getLibraryUsage: 'sg:getLibraryUsage',
  clearLibrary: 'sg:clearLibrary',
  getState: 'sg:getState',
  getPeaks: 'sg:getPeaks',
  getSamples: 'sg:getSamples',
  getMediaUrl: 'sg:getMediaUrl',
  addMarker: 'sg:addMarker',
  moveMarker: 'sg:moveMarker',
  nudgeMarker: 'sg:nudgeMarker',
  removeMarker: 'sg:removeMarker',
  updateMarker: 'sg:updateMarker',
  setSettings: 'sg:setSettings',
  undo: 'sg:undo',
  redo: 'sg:redo',
  save: 'sg:save',
  saveAs: 'sg:saveAs',
  updateAlbum: 'sg:updateAlbum',
  setCover: 'sg:setCover',
  pickCover: 'sg:pickCover',
  getCoverUrl: 'sg:getCoverUrl',
  getExportInfo: 'sg:getExportInfo',
  setExportOptions: 'sg:setExportOptions',
  chooseExportDir: 'sg:chooseExportDir',
  chooseWatchFolder: 'sg:chooseWatchFolder',
  exportAlbum: 'sg:exportAlbum',
  openFolder: 'sg:openFolder',
  exportProgress: 'sg:exportProgress',
  previewSuggestions: 'sg:previewSuggestions',
  suggestSplits: 'sg:suggestSplits',
  acceptSuggestion: 'sg:acceptSuggestion',
  rejectSuggestion: 'sg:rejectSuggestion',
  acceptAllSuggestions: 'sg:acceptAllSuggestions',
  clearSuggestions: 'sg:clearSuggestions',
  analysisProgress: 'sg:analysisProgress',
  aiActivity: 'sg:aiActivity',
  pickMarkerFile: 'sg:pickMarkerFile',
  importMarkers: 'sg:importMarkers',
  exportMarkers: 'sg:exportMarkers',
  copyText: 'sg:copyText',
  toolStatus: 'sg:toolStatus',
  installTool: 'sg:installTool',
  toolProgress: 'sg:toolProgress',
  cancelDownload: 'sg:cancelDownload',
  linkProbe: 'sg:linkProbe',
  linkDownload: 'sg:linkDownload',
  linkProgress: 'sg:linkProgress',
  linkApply: 'sg:linkApply',
  getTranscript: 'sg:getTranscript',
  transcribe: 'sg:transcribe',
  cancelTranscribe: 'sg:cancelTranscribe',
  transcribeStatus: 'sg:transcribeStatus',
  titlesFromLyrics: 'sg:titlesFromLyrics',
  lookUpLyrics: 'sg:lookUpLyrics',
  identifySongs: 'sg:identifySongs',
  identifyProgress: 'sg:identifyProgress',
  cancelIdentify: 'sg:cancelIdentify',
  applySongTitles: 'sg:applySongTitles',
  getJam: 'sg:getJam',
  analyseJam: 'sg:analyseJam',
  cancelJam: 'sg:cancelJam',
  setJamDownbeat: 'sg:setJamDownbeat',
  jamStatus: 'sg:jamStatus',
  getJamDevice: 'sg:getJamDevice',
  setJamDevice: 'sg:setJamDevice',
  getStems: 'sg:getStems',
  separateStems: 'sg:separateStems',
  cancelStems: 'sg:cancelStems',
  stemsStatus: 'sg:stemsStatus',
  deleteStems: 'sg:deleteStems',
  exportStems: 'sg:exportStems',
  searchRecordings: 'sg:searchRecordings',
  linkRecording: 'sg:linkRecording',
  unlinkRecording: 'sg:unlinkRecording',
  hasSetlistKey: 'sg:hasSetlistKey',
  setSetlistKey: 'sg:setSetlistKey',
  searchSetlists: 'sg:searchSetlists',
  matchSetlist: 'sg:matchSetlist',
  applySetlist: 'sg:applySetlist',
  unlinkSetlist: 'sg:unlinkSetlist',
  openCatalogue: 'sg:openCatalogue',
  state: 'sg:state',
  progress: 'sg:progress',
  command: 'sg:command',
  openFile: 'sg:openFile',
} as const;
