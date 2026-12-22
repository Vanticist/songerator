# Contributing

Thanks for helping. Songerator is a Windows desktop app; you need Windows and Node.js 22
or later.

## Getting started

```
npm install
npm run dev
```

If `npm install` leaves `node_modules/electron/dist` missing, run `node node_modules/electron/install.js`.

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first; [docs/SPEC.md](docs/SPEC.md) says what
the app must do, and [CLAUDE.md](CLAUDE.md) lists where the code knowingly departs from it.

## Before you open a pull request

```
npm run check        # typecheck + lint + format check + unit tests
npm run test:e2e     # builds the app and runs the Playwright tests against it
```

- `npm run format` fixes formatting (Prettier); `npm run lint` runs ESLint.
- Unit tests download whisper.cpp, a speech model (≈150 MB) and yt-dlp once into
  `%TEMP%\songerator-test-tools`, and call lrclib.net. Set `SG_OFFLINE=1` to skip those.
- `npm run test:perf` generates a 2 GB WAV for the 3-hour performance test; run it when you touch
  opening, peaks or the waveform.

## Rules the code depends on

- **The source recording is never written to.** Work from the WAV cache.
- **Sample-exact.** Markers are sample indices. Exports are ALAC only, and every export is
  decoded again and compared with the cache (`src/core/verify.ts`). Don't weaken that check.
- **Every edit goes through `Session`** (`src/core/session.ts`), so undo, the unsaved-changes state, the UI and the
  MCP server stay in step. Give each edit a clear undo label.
- **One job per module.** Session features live in `src/core/session/` and see only
  `EditContext`; IPC handlers are grouped by feature in `src/main/ipc/`; MCP reading and editing
  are separate classes. When a file starts doing a second job, split it rather than grow it.
- **`src/core` has no Electron imports.** The UI may import only core modules without Node
  imports (`tests/architecture.test.ts`).
- **Nothing goes online unless the user asks.** New network features need a visible button and
  must say what they send. Never send the recording.
- **New runtime dependencies need a good reason.** The app bundles only ffmpeg; extra programs
  are downloaded on first use with the user's consent and a pinned SHA-256 (`src/core/tools.ts`).

## Common changes

**A new `window.api` method:** add it to `Api` and its channel to `IPC` in
`src/shared/api.ts`, expose it in `src/preload/index.ts`, and register it in
the feature's file in `src/main/ipc/` with `handle('name', …)` (a new feature gets its own file,
registered in `src/main/ipc/index.ts`). The types connect all three.

**A new kind of edit:** add a method to the matching feature class in `src/core/session/`
(or a new class there, created in `Session`'s constructor). It builds a new `Project` and calls
`ctx.commit(next, 'Undo label')`. Test it against a stub `EditContext`, as
`tests/sessionFeatures.test.ts` does.

**A new MCP tool:** add the operation to `ProjectOps` and `OP_NAMES` in `src/mcp/service.ts`,
implement it in `ProjectQueries` (`queries.ts`, read-only) or `ProjectEdits` (`edits.ts`), forward
it from `ProjectService`, and describe it in `TOOLS` in `src/mcp/toolDefs.ts`. Update the table in [docs/MCP.md](docs/MCP.md) and the tool list in
`e2e/at10-mcp.spec.ts`.

**A keyboard shortcut:** `src/renderer/src/lib/useShortcuts.ts`, the help overlay
(`HelpOverlay.tsx`) and, if it has a menu item, `src/main/menu.ts`.

## Tests

- Core logic: Vitest in `tests/`. Fixtures are generated with ffmpeg in a temp folder whose path
  has spaces and non-English characters (`tests/fixtures.ts`). Keep that: users have such paths.
- The app: Playwright drives Electron in `e2e/`. Test-only settings are environment variables
  (`SG_PROJECTS_DIR`, `SG_USER_DATA`, `SG_TOOLS_DIR`, `SG_LRCLIB_URL`, …; see `e2e/app.ts`).
- The acceptance tests from the spec (AT-01 … AT-10) are named after their ID.

## Style

Prettier formats everything (single quotes, 160 columns). Comments explain why, not what. UI
text is plain English, short, and says what will happen.

## License

Songerator is licensed under the GNU GPL v3 or later (see [LICENSE](LICENSE)). By
contributing you agree that your contributions are licensed the same way.
