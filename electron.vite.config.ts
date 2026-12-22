import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    build: {
      rolldownOptions: {
        // index: the app. mcp: the MCP server, run by `--mcp` as plain Node (ELECTRON_RUN_AS_NODE).
        // worker: Jam analysis and stem separation, also plain Node, so heavy maths never blocks the window.
        input: { index: 'src/main/index.ts', mcp: 'src/mcp/main.ts', worker: 'src/main/worker.ts' },
      },
    },
  },
  preload: {
    build: {
      // Sandboxed preload scripts must be CommonJS.
      rolldownOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
  },
});
