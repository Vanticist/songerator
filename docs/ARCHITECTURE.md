# Architecture

How Songerator is put together, for people changing it. What the app must do is in
[SPEC.md](SPEC.md); decisions that depart from it are listed in [CLAUDE.md](../CLAUDE.md).

## Processes

```
┌───────────────────────────┐   window.api (IPC)   ┌──────────────────────────────┐
│ Renderer (React, sandbox) │ ◄──────────────────► │ Main process (Electron)      │
│ src/renderer              │   src/preload        │ src/main                     │
│ waveform, lists, dialogs  │                      │ window, menu, dialogs, IPC   │
└───────────────────────────┘                      │        │                     │
                                                   │        ▼                     │
                                                   │ Session (src/core)           │──► ffmpeg, whisper.cpp, yt-dlp
                                                   │        ▲                     │
                                                   └────────┼─────────────────────┘
                                                            │ WebSocket on 127.0.0.1 (token)
                                                   ┌────────┴─────────────────────┐
  AI client (Claude…) ◄── stdio, MCP ──────────────│ MCP server: exe --mcp        │
                                                   │ src/mcp (plain Node)         │
                                                   └──────────────────────────────┘
```

- **src/core** does all the audio and project work, with no Electron imports. The app, the MCP
  server and the command-line splitter (`src/cli`) all use it. Most tests run here, under Node.
- **src/main** owns the window and the one open `Session`, and turns `window.api` calls into
  Session calls (`ipc/`, one file per feature). `appState.ts` holds the state, `menu.ts` the menu;
  `*Flow.ts` files hold the longer jobs (`exportFlow`, `linkFlow`, `toolsFlow` for tool downloads,
  `transcribeFlow`, `identifyFlow`).
- **src/preload** exposes `window.api`. Its shape is `Api` in `src/shared/api.ts`; `ipc/handle.ts`
  registers handlers through `handle()`, which is typed from `Api`, so the two must agree.
- **src/renderer** is React. It may import from `src/core` only modules with no Node imports
  (for example `model.ts`, `lyrics.ts`); `tests/architecture.test.ts` checks this, because a Node
  import crashes the sandboxed window at startup.
- **src/mcp** is the MCP server. An AI client starts `Songerator.exe --mcp`, which relaunches
  itself as plain Node (`ELECTRON_RUN_AS_NODE`), because an Electron main process cannot read
  stdin on Windows. If the app is running, the server forwards every call to it over a local
  WebSocket, so the AI edits the same Session the user sees (and undo covers both). If not, it
  edits the project file directly. `projects.ts` finds projects and picks the live or file
  Session; `queries.ts` and `edits.ts` implement the tools; `toolDefs.ts` describes them to the
  AI; `server.ts` and `link.ts` are the transport.

## Listen and Make an album (milestone 13)

Opening a recording **listens** to it: waveform, lyrics, chords, instruments. Nothing is asked and
nothing is saved. **Make an album** names it, shows the album tools (splits, titles, cover,
export) and from then on there is something to save: an album file, `.sgtr`, written only when
the user saves (Ctrl+S). Closing, opening something else or going Home with unsaved work asks
Save / Don't save / Cancel.

## On disk

```
<anywhere>\Live at the Lantern Room.sgtr   the album: recording path + fingerprint, album details,
                                         cover (embedded), markers, suggestions, settings
%APPDATA%\Songerator\
  library\index.json                     recordings known: paths seen, albums saved
  library\<fingerprint>\                 everything worked out from one recording
    source.stamp.json                    the source's size, modified time, fingerprint and SHA-256
    source.wav                           decoded PCM (not created when the source is already a PCM WAV)
    peaks.bin                            waveform min/max pyramid
    analysis.json                        loudness and spectral flatness every 50 ms
    transcript.json, jam.json, stems\    lyrics, chords and beats, instruments, if made
    cover-<hash>.jpg                     cover art in use
  recovery\<fingerprint>-<id>.sgtr       unsaved albums, every 30 s; offered after a crash
  recent.json                            recently saved or opened albums
```

The fingerprint (`library.ts`) is a hash of the file's size and its first and last 4 MB: it finds
the same recording after a move, a rename or a copy to another drive without reading 2 GB. The
SHA-256 of the whole file is still checked when an album opens, so a changed recording is
noticed. The source recording is only ever read. The library can be cleared from the start
screen (except the recording that is open); it is rebuilt from the source when needed.

An album file is self-contained apart from the recording: the cover is embedded (base64), so a
`.sgtr` can be mailed or moved and opens on another computer that has the recording. When the
recording is not at its saved path, the library's index is asked where else it has been seen.

Projects from before `.sgtr` (`<name>.csproj.json` with a `cache` folder next to it) still open:
the cache folder moves into the library, and the first Save writes a `.sgtr`. The MCP server
writes such a file back in its own format.

## Editing

All edits go through `Session` (`src/core/session.ts`). Session itself only opens, saves,
undoes and redoes (`Session.openRecording` to listen, `Session.openProject` for an album file); the edits are feature classes in `src/core/session/`, each reached as a field:

| Field         | Class             | Does                                                         |
| ------------- | ----------------- | ------------------------------------------------------------ |
| `markers`     | `MarkerEdits`     | add, move, nudge, remove, rename markers                     |
| `album`       | `AlbumEdits`      | album details, cover art, album + track metadata in one step |
| `suggestions` | `SuggestionEdits` | detector suggestions and AI proposals; accept, reject        |
| `imports`     | `MarkerImport`    | apply a tracklist, CUE sheet or label file                   |
| `lyrics`      | `LyricsFeature`   | transcript, titles from the chorus                           |
| `analysis`    | `AnalysisCache`   | loudness analysis, computed once and cached                  |
| `audio`       | `AudioReader`     | raw samples for the waveform's deep zoom                     |

The features see only `EditContext` (`session/context.ts`): the current project, the audio, and
`commit(next, label)`. None of them knows about undo, saving or the others, so each can be
tested with a stub (`tests/sessionFeatures.test.ts`). Each edit:

1. builds a new immutable `Project` (`model.ts`),
2. checks the invariants (first marker at 0, sorted, unique, inside the recording),
3. pushes one undo step with a label (`history.ts`),
4. emits `change` (the UI and the MCP link listen), and
5. marks the album unsaved when it differs from what was saved (`session/store.ts` compares the
   saved content, so undoing back to it makes it clean again).

Markers are sample indices, never seconds. Snapping moves a marker to the nearest sample within
±5 ms where both channels cross zero (`snap.ts`).

## Design (milestone 14)

One design language, in `src/renderer/src/styles.css` (`@theme`) and, for the canvases,
`lib/theme.ts`: five surfaces from `sunken` to `raised`, one accent (`accent-300…600`, iris),
hairline `line` borders, Segoe UI Variable. Icons are Lucide at 16 px, stroke 1.75
(`ToolbarButton`'s `ICON`); an icon-only button has its name as `aria-label` and tooltip. Three
button looks: ghost, primary (the screen's main action: Make an album, Export), toggle (Snap,
unsaved Save).

Panels are resized by dragging their edges (`ResizeHandle`, `usePanelSize`; double-click resets)
and the sizes are kept in localStorage. The timeline works like a video editor's: Ctrl+wheel
zooms at the mouse, the ruler always scrubs (even over a split), M splits at the playhead and
Shift+M at the mouse, ↑/↓ jump between splits (`lib/splits.ts`).

Listen shows chords like Chordify (`JamPanel`): the chord now and the next one with a count of
beats, over a strip of beats that glides past a fixed line. The strip is moved by a transform on
the player's frame clock; React renders only when the beat changes.

## The waveform

`Waveform.tsx` is the React part: sizing, pointer and wheel handling, fetching raw samples for
deep zoom. What it draws is `lib/waveformPaint.ts`, a pure function of a `Scene` with one painter
per layer (excluded ranges, wave, ruler, suggestions, markers); what is under the pointer is
`lib/waveformHit.ts`.

Keeping it smooth (milestone 12, checked by `e2e/responsive.spec.ts` and
`tests/architecture.test.ts`):

- **One clock.** `Player` (`lib/player.ts`) is the playback engine: it owns the `<audio>`
  element, position, speed and stems routing, and runs the only `requestAnimationFrame` loop.
  Anything that follows the playhead subscribes with `player.onFrame((position, playing) => …)`
  and updates the DOM directly or sets React state only when its value changes.
- **Paint only what changed.** The waveform and overview canvases are repainted when their scene
  changes (view, markers, suggestions, a drag), never just because time passed. The playhead is
  a 1 px element over each canvas, moved with a CSS transform.
- **Fill, don't stroke.** Waveform columns are `fillRect`s. A stroked path of ~1000 vertical
  lines took the GPU ~280 ms with Windows display scaling at 125 %; rectangles take under 1 ms.

## Export

`exportPlan.ts` turns the project into tracks (sample ranges, tags, file names).
`exporter.ts` streams each range from the WAV cache into ffmpeg as ALAC in an `.m4a` with the
iTunes gapless flag; only the very start and end of the album (and edges next to skipped
segments) get a 10 ms fade. `verify.ts` then decodes every file again and compares it with the
cache, sample by sample. Optional extras: one file with chapters (`chapters.ts`, `.m4a` or
`.m4b`, plus a CUE sheet) and the Apple Music import through its watch folder (`appleMusic.ts`).

## Help with splitting

- **Suggestions** (`analysis.ts`): one pass computes loudness and spectral flatness every 50 ms;
  silences and applause are found from that, so changing the threshold is instant.
- **Marker files** (`markersIO.ts`): tracklists, CUE sheets, Audacity labels, both ways.
- **Links** (`linkImport.ts`): yt-dlp reads a page's details and downloads the audio.
- **Lyrics** (`transcript.ts`, `lyrics.ts`, `identify.ts`): whisper.cpp transcribes in 5-minute
  pieces; songs are recognised by searching LRCLIB for repeated phrases and comparing lyrics.
- **AI** (`src/mcp`): tools to read the analysis and transcript and to propose markers, which
  appear as suggestions for the user to accept.

## Jam mode

`src/core/jam/` finds beats, bars and chords with two neural models run by ONNX Runtime:

- `engines.ts` defines `BeatTracker` and `ChordRecognizer`; `analyze.ts` depends only on these,
  so a model can be replaced (or faked in tests) without touching the rest.
- `beatThis.ts` (log-mel front end, 30 s windows, peak picking) and `lvChordia/` (tuning, hybrid
  CQT, Viterbi decoder, libsoxr bridge) are ports of the models' reference code.
- `core/ml/onnx.ts` (shared with Stems) picks the device per model: it times the CPU and each DirectML adapter once and
  remembers the fastest in `%APPDATA%\Songerator\jam-devices.json`. A GPU that fails
  mid-run is forgotten and the run finishes on the CPU (`job.ts`).
- Work runs in a separate process (`src/main/worker.ts`, plain Node, shared with Stems), so the
  window never stalls; `jamFlow.ts` starts and stops it through `backgroundJob.ts`. Results go to `cache/jam.json` per track (split at
  10 minutes), so a stopped run resumes and moving one marker redoes only the tracks it touches.
- `types.ts`, `chords.ts`, `meter.ts` and `grid.ts` have no Node imports; the Jam panel
  (`JamPanel.tsx`) uses them to draw the bars and name chords (transpose, capo, simple).
- Only the songs the user picks are analysed (`analyseJam(trackIds)`); pieces of other tracks
  already done are kept as long as their range is unchanged.

### Jam accuracy (milestone 16)

- **"This is 1"** (the 1 key in Listen, or the button): the beat nearest the playhead becomes
  the "one" of its piece. It is stored as `downbeatAnchor` in `jam.json`, with the recording, so
  it stays after reopening. `anchoredDownbeats` (grid.ts) then counts the bars from that beat
  with the bar length the model found. The model's own downbeats are kept, so the correction
  can be moved again or cleared, and a re-analysis keeps it.
- **Chords from the instruments**: for a separated song, the chord model hears bass, guitar,
  piano and other from its stems file (`readInstruments22k`), without the voice and drums.
  Beats still come from the whole mix. Each piece records its `chordSource`, and a song
  separated after its chords were found offers "Chords from instruments".
- Checked against a real live recording: a free-time opening jam gets no steady beat and no
  chords (correctly), and once the band plays in time the beat model finds 4/4 and its "ones"
  are steady. Where a model still puts the "one" elsewhere, "this is 1" corrects it.

## Stems

`src/core/stems/` separates songs into vocals, drums, bass, guitar, keys and other with
HT-Demucs 6-stem (ONNX; the STFT is inside the graph, so it takes and returns plain audio):

- `separator.ts` is the `StemSeparator` interface; `separate.ts` depends only on it. It runs
  7.8 s pieces overlapping by a quarter with linear cross-fades that sum to 1, and streams the
  result to one 12-channel 16-bit 44.1 kHz WAV per track (six stereo stems, `STEMS` order) in
  `cache/stems/htdemucs_6s/<start>-<end>.wav`. Named by sample range: a moved marker leaves the
  track unseparated, and `prune` removes files of old ranges.
- `job.ts` runs in the shared worker; the graphics card is used if `pickDevice` finds it faster
  (on cards with little video memory DirectML runs out of memory and the CPU is used, about 0.6× real time).
- Playback: `Player` (renderer) plays a separated song from its stems file only while the
  mixer changes something; one element plays the 12-channel file through Web Audio (splitter →
  a gain per channel → stereo), so stems never drift. Positions stay in recording samples; at a
  song's end it switches back to the recording. `sg-media://stems/<trackId>` serves the files.
- `export.ts` writes each stem and the current mix as ALAC in one ffmpeg run, into
  `<album folder>\Stems\<track>\`.

## Catalogue

`src/core/catalogue/` links a project to music catalogues; nothing changes without the user:

- `musicbrainz.ts` searches recordings (title + artist) and flags live ones; `setlistfm.ts`
  finds shows by artist and date/year/city with the user's API key. Both use `core/net.ts`
  (`ThrottledJson`: spacing, cache, retry on 429/5xx), as does the LRCLIB search.
- `align.ts` is pure: each track gets evidence per setlist song (title similarity, or the
  song's name sung in its transcript), then a Needleman–Wunsch alignment keeps setlist order,
  so tracks without evidence are filled in from their neighbours (`basis: 'order'`). Excluded
  tracks never get a song; a track that clearly is another song is never forced.
- `session/catalogue.ts` (`CatalogueEdits`) stores `marker.link` (MusicBrainz) and
  `album.setlist` (setlist.fm) and applies reviewed titles as one undo step.
- `main/catalogueFlow.ts` and `ipc/catalogue.ts`; the key is in app settings
  (`setlistFmApiKey`). `main/appInfo.ts` names the app in User-Agent headers (no personal
  contact details). `SG_MUSICBRAINZ_URL` / `SG_SETLISTFM_URL` point at fakes in e2e.

**Identify** (milestone 15): each track row has an Identify button (`IdentifyDialog`): Song and
Artist fields, prefilled; MusicBrainz is asked once per Enter, never while typing; Use sets
title, artist and link in one undo step (`CatalogueEdits.linkRecording` with `useNames`). The
line sung most often in the track is offered as a hint. Guessing from the lyrics (lrclib) stays
in the Lyrics dialog as a secondary way.

## Optional tools and the network

yt-dlp, whisper.cpp and the speech models are not bundled. `tools.ts` downloads one only after
the user agrees, checks its SHA-256, and keeps it in `%APPDATA%\Songerator\tools`. The app
goes online only for something the user asked for: opening a link, downloading a tool, "Look
up", "Identify songs online", or a catalogue search. Keep it that way.
