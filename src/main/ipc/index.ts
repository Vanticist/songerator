/** All IPC handlers, one module per feature. */
import { registerEditing } from './editing.js';
import { registerCatalogue } from './catalogue.js';
import { registerStems } from './stems.js';
import { registerExport } from './export.js';
import { registerJam } from './jam.js';
import { registerLinks } from './links.js';
import { registerLyrics } from './lyrics.js';
import { registerMarkerFiles } from './markerFiles.js';
import { registerProject } from './project.js';
import { registerSuggestions } from './suggestions.js';

export function registerIpc(): void {
  registerProject();
  registerEditing();
  registerSuggestions();
  registerMarkerFiles();
  registerExport();
  registerLyrics();
  registerLinks();
  registerJam();
  registerCatalogue();
  registerStems();
}
