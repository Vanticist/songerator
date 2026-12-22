/** What the UI and the MCP server see of an open recording or album. */
import type { Project } from '../model.js';

export interface SessionState {
  /** The album's .sgtr file; null while it is untitled or only being listened to. */
  projectPath: string | null;
  /** Where Save As suggests saving. */
  suggestedPath: string | null;
  /** An album (made, or opened from a file), not just a recording being listened to. */
  isAlbum: boolean;
  /** Unsaved work on the album. */
  dirty: boolean;
  /** The recording's library fingerprint. */
  fingerprint: string;
  project: Project;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  /** Epoch ms of the last successful save, or null. */
  savedAt: number | null;
  saveError: string | null;
  /** Bumped on every change, so the UI and tests can tell states apart. */
  revision: number;
}
