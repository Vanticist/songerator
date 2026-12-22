/**
 * Entry point of the MCP server process. Runs as plain Node (Electron with
 * ELECTRON_RUN_AS_NODE), because an Electron main process cannot read stdin on Windows.
 * The app's folders come from the parent process (see src/main/mcpMain.ts).
 */
import { appFolder } from '../core/appName.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runStdioServer } from './server.js';
import { ProjectService } from './service.js';

// stdout carries the MCP protocol: route all logging to stderr.
const toStderr = (...a: unknown[]) => console.error(...a);
console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;

const env = (name: string): string => {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is not set; start the MCP server with "Songerator.exe --mcp"`);
    process.exit(2);
  }
  return v;
};

const userData = env('SG_MCP_USER_DATA');
const projectsRoot = env('SG_MCP_PROJECTS_DIR');
const libraryRoot = env('SG_MCP_LIBRARY_DIR');

/** Album files the app opened lately (it keeps the list in recent.json). */
let recent: string[] = [];
try {
  recent = JSON.parse(await readFile(join(userData, 'recent.json'), 'utf8')) as string[];
} catch {
  /* none yet */
}
const musicDir = env('SG_MCP_MUSIC_DIR');

/** Same rule as the app (src/main/exportFlow.ts): saved setting, test override, Music folder. */
async function exportDir(): Promise<string> {
  try {
    const s = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8')) as { exportDir?: string };
    if (s.exportDir) return s.exportDir;
  } catch {
    /* no settings yet */
  }
  return process.env.SG_EXPORT_DIR || appFolder(musicDir);
}

await runStdioServer({
  userDataDir: userData,
  version: process.env.SG_MCP_VERSION ?? '0.0.0',
  local: () => new ProjectService({ projectsRoot: () => projectsRoot, libraryRoot: () => libraryRoot, recent: () => recent, exportDir }),
});
process.exit(0);
