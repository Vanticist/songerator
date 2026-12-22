/**
 * `Songerator.exe --mcp`: start the MCP server for an AI client (spec §9), with no window.
 * An Electron main process cannot read stdin on Windows, so this relaunches the same exe as
 * plain Node (ELECTRON_RUN_AS_NODE) running out/main/mcp.js, with stdin/stdout passed through.
 */
import { app } from 'electron';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

export function runMcpMode(projectsRoot: () => string, libraryRoot: () => string): void {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'mcp.js')], {
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      SG_MCP_USER_DATA: app.getPath('userData'),
      SG_MCP_PROJECTS_DIR: projectsRoot(),
      SG_MCP_LIBRARY_DIR: libraryRoot(),
      SG_MCP_MUSIC_DIR: app.getPath('music'),
      SG_MCP_VERSION: app.getVersion(),
    },
  });
  child.on('exit', (code) => app.exit(code ?? 0));
  child.on('error', (e) => {
    console.error('Could not start the MCP server:', e);
    app.exit(1);
  });
}
