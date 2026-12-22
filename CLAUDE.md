# Songerator

Windows desktop app. Full spec: docs/SPEC.md — read it before any task. How the code fits together: docs/ARCHITECTURE.md; contributor rules: CONTRIBUTING.md. License: GPL-3.0-or-later.

- Stack: Electron + electron-vite, React + TypeScript, wavesurfer.js, bundled ffmpeg. No other dependencies without asking.
- Build one milestone at a time (spec section 11). A milestone is done only when its acceptance tests pass.
- Never modify the source audio file. Export ALAC only.
- Commit after each milestone with a clear message.

## Decisions made while building (deviations from the spec, with reasons)

- Waveform is a hand-written canvas (src/renderer/src/components/Waveform.tsx), not wavesurfer.js: wavesurfer lays the waveform out as one wide element, which cannot reach FR-02's single-sample zoom on a 3-hour file.
- Playback uses an <audio> element streaming the cache WAV over the sg-media:// protocol (Range requests), not Web Audio: an AudioBuffer of 3 hours needs ~4 GB RAM. preservesPitch gives 0.5–2x without pitch change.
- Peaks are stored as binary cache/peaks.bin (not peaks.json): JSON for 3 hours is ~30 MB and too slow for the 2 s reopen target.
- A 16/24-bit PCM WAV source is used directly (read-only) as its own cache instead of being copied.
- Split suggestions use an RMS envelope (one value per 50 ms, cached in cache/analysis.json) instead of ffmpeg silencedetect: one pass over the WAV, then any threshold is instant, so the dialog can show the gap count live. The same pass stores spectral flatness per window; applause = loud + flat (noise-like) for ≥ 2 s (src/core/analysis.ts findApplause). 3 hours analyse in ~5 s.
- MCP (src/mcp): `--mcp` relaunches the exe with ELECTRON_RUN_AS_NODE running out/main/mcp.js, because an Electron main process cannot read stdin on Windows. The app-to-MCP WebSocket server is hand-written (src/mcp/ws.ts, ~150 lines) instead of adding `ws`; the client is Node's built-in WebSocket. Lock file: <userData>/mcp-link.json {port, token, pid}. Uses the SDK's low-level Server with JSON schemas (no direct zod import). Project ids are project file paths. When the app is closed, the MCP process edits the project file directly. Setup for clients: docs/MCP.md.
- Optional tools (yt-dlp, whisper.cpp + models) are not bundled: src/core/tools.ts downloads them on first use after the user agrees (ToolConsent), SHA-256 checked, into <userData>/tools (SG_TOOLS_DIR overrides; tests share %TEMP%/songerator-test-tools; SG_OFFLINE=1 skips network tests).
- Transcripts: whisper.cpp in 5-minute pieces, saved after each to cache/transcript.json so a stopped run resumes. whisper-cli cannot open non-ASCII paths, so it runs in an ASCII temp folder with relative names.
- Song identification (src/core/identify.ts): LRCLIB searches titles/artists, not lyric text, so repeated phrases from each track find candidates and the downloaded lyrics are scored against the transcript (word + word-pair overlap); near ties go to the album artist, then the show's most-matched artist. Requests are spaced 300 ms, cached, retried on 429. SG_LRCLIB_URL points it at a fake in e2e.
- Jam mode (src/core/jam): Beat This! (beats/downbeats) and LV-Chordia (chords), MIT models run with onnxruntime-node; DirectML gives NVIDIA/AMD/Intel GPUs with no vendor downloads. A GPU is not always faster (an integrated GPU, or DirectML for some models, can be slower than the CPU), so onnx.ts times every device once per model and caches the winner (userData/jam-devices.json). Analysis runs in out/main/jamWorker.js (ELECTRON_RUN_AS_NODE child) because the JS front ends would block the main process. libsoxr comes from wasm-audio-resampler (LGPL wasm) because bundled ffmpeg has no soxr; licenses/THIRD_PARTY.md lists every notice.
- Stems (src/core/stems): HT-Demucs 6-stem ONNX (Meta, MIT; StemSplit's export, fp16-stored weights, pinned). One 12-channel 16-bit WAV per track in the cache, because a single <audio> element through Web Audio (splitter → gains → stereo) keeps six stems in sync, which six elements would not; Chromium plays 12-channel WAV (tested). The mixer is used only when not neutral, so untouched songs play the original. DirectML runs out of memory on cards with little video memory (the model's iSTFT), so pickDevice falls back to the CPU (~0.6× real time). Jam and Stems share src/main/worker.ts and backgroundJob.ts.
- Songerator's name lives in src/core/names.ts (APP_NAME). Environment variables use the SG_ prefix. Project files from before .sgtr (*.csproj.json) still open and are saved as .sgtr.
- Listen and Make an album are separate (milestone 13; the spec had one project per recording with autosave). Derived data lives in a library keyed by a fingerprint (size + first/last 4 MB, src/core/library.ts) in <userData>/library (SG_LIBRARY_DIR), so a moved or copied recording finds it. Only albums are saved, explicitly, as .sgtr (src/core/albumFile.ts: JSON, cover embedded); unsaved work is compared by content, kept every 30 s in <userData>/recovery and asked about on close. Old .csproj.json projects open and are adopted. Tests: SG_TEST_SAVE_DIR replaces the Save dialog, SG_TEST_UNSAVED=save|discard|cancel answers the close question. Single-instance, so double-clicking a .sgtr opens it in the running window.
- Design (milestone 14): Lucide icons (lucide-react, ISC; approved). Tokens in styles.css @theme, mirrored for canvases in lib/theme.ts. Panel sizes in localStorage (sg.panel.*). Shared constants the window needs go in Node-free modules (core/names.ts holds APP_NAME).
- Jam accuracy (milestone 16): "this is 1" is stored per piece in jam.json (downbeatAnchor), not as an album edit. It belongs to the recording, works in Listen without a file, is not undoable, and is cleared by pressing 1 elsewhere. Chords of separated songs come from stems channels 4–11 (no vocals, drums).
- The renderer may import only Node-free core modules (e.g. core/lyrics.ts, not core/transcript.ts); a Node import crashes the window at startup. tests/architecture.test.ts enforces it.
- All edits go through src/core/session.ts (one undo history, autosave); the MCP server must use it too. Edits live in feature classes under src/core/session/ that see only EditContext; IPC handlers are in src/main/ipc/<feature>.ts; keep each module to one job (SRP).

## Commands

- `npm test` (Vitest, core) · `npm run test:e2e` (build + Playwright, Electron) · `npm run test:perf` (AT-05, generates a 2 GB WAV)
- `npm run dev` runs the app with hot reload · `npm run typecheck` · `npm run lint` · `npm run format` · `npm run check` (all of typecheck, lint, format check, unit tests)
- TypeScript: `tsc` is TS 7 (package alias `@typescript/native`); the package named `typescript` is Microsoft's TS 6 compatibility build (@typescript/typescript6), only because typescript-eslint cannot use the TS 7 API yet. Remove the alias once it can.
- `npm run dist` builds the installer: release/Songerator Setup <version>.exe (electron-builder.yml; not code-signed)
- `npm run test:packaged` builds release/win-unpacked and runs the e2e tests against the packaged exe (SG_APP_EXE)
- `build/icon.svg` is the icon source; `npx electron scripts/render-icon.cjs` renders build/icon.png
- If `node_modules/electron/dist` is missing after install, run `node node_modules/electron/install.js`.
