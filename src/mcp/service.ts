/**
 * What the AI can do with projects (spec §9), as plain JSON in and out. Runs inside the app
 * (edits go to the live Session, so they appear at once and join its undo history) or, when
 * the app is not running, inside the MCP process against the project file.
 *
 * Times are seconds throughout. Tracks are numbered from 1, as in the app.
 * Export, Apple Music import and deleting files are deliberately not here.
 */
import type { AlbumFields, Session } from '../core/session.js';
import { ProjectEdits } from './edits.js';
import { ProjectAccess } from './projects.js';
import { ProjectQueries } from './queries.js';

export interface ProposedMarker {
  time: number;
  title?: string;
  reason?: string;
  confidence?: number;
}

export interface MarkerSpec {
  time: number;
  title?: string;
  artist?: string | null;
  excluded?: boolean;
}

export interface TrackFields {
  track?: number;
  markerId?: string;
  title?: string;
  artist?: string | null;
  comment?: string | null;
  excluded?: boolean;
}

/** The operations the MCP tools call; the same names are used over the app link. */
export interface ProjectOps {
  listProjects(): Promise<unknown>;
  getProject(a: { projectId: string }): Promise<unknown>;
  getAnalysis(a: { projectId: string; start?: number; end?: number; thresholdDb?: number; minSilenceSec?: number }): Promise<unknown>;
  getLoudnessWindow(a: { projectId: string; start: number; end: number; resolutionMs?: number }): Promise<unknown>;
  proposeMarkers(a: { projectId: string; markers: ProposedMarker[]; replace?: boolean; client?: string }): Promise<unknown>;
  setMarkers(a: { projectId: string; markers: MarkerSpec[]; replace?: boolean; client?: string }): Promise<unknown>;
  setMetadata(a: { projectId: string; album?: AlbumFields; tracks?: TrackFields[]; client?: string }): Promise<unknown>;
  previewExport(a: { projectId: string }): Promise<unknown>;
  getTranscript(a: { projectId: string; start?: number; end?: number }): Promise<unknown>;
  getChords(a: { projectId: string; track: number }): Promise<unknown>;
}

export const OP_NAMES = [
  'listProjects',
  'getProject',
  'getAnalysis',
  'getLoudnessWindow',
  'proposeMarkers',
  'setMarkers',
  'setMetadata',
  'previewExport',
  'getTranscript',
  'getChords',
] as const satisfies readonly (keyof ProjectOps)[];

export interface ServiceOptions {
  projectsRoot: () => string;
  /** The recordings library's folder. */
  libraryRoot: () => string;
  /** The project open in the app, if any. */
  openSession?: () => Session | null;
  exportDir: () => Promise<string>;
  /** Told about AI edits, for a notice in the app. */
  onActivity?: (message: string) => void;
  /** Recently opened album files, newest first. */
  recent?: () => string[];
}

/**
 * The operations by name, for the MCP server and the app link. Reading and editing live in
 * ProjectQueries and ProjectEdits; finding a project in ProjectAccess.
 */
export class ProjectService implements ProjectOps {
  private readonly queries: ProjectQueries;
  private readonly edits: ProjectEdits;

  constructor(opts: ServiceOptions) {
    const access = new ProjectAccess(opts);
    this.queries = new ProjectQueries(access, opts.exportDir);
    this.edits = new ProjectEdits(access, opts.onActivity);
  }

  listProjects = () => this.queries.listProjects();
  getProject: ProjectOps['getProject'] = (a) => this.queries.getProject(a);
  getAnalysis: ProjectOps['getAnalysis'] = (a) => this.queries.getAnalysis(a);
  getLoudnessWindow: ProjectOps['getLoudnessWindow'] = (a) => this.queries.getLoudnessWindow(a);
  previewExport: ProjectOps['previewExport'] = (a) => this.queries.previewExport(a);
  getTranscript: ProjectOps['getTranscript'] = (a) => this.queries.getTranscript(a);
  getChords: ProjectOps['getChords'] = (a) => this.queries.getChords(a);
  proposeMarkers: ProjectOps['proposeMarkers'] = (a) => this.edits.proposeMarkers(a);
  setMarkers: ProjectOps['setMarkers'] = (a) => this.edits.setMarkers(a);
  setMetadata: ProjectOps['setMetadata'] = (a) => this.edits.setMetadata(a);
}
