# Songerator: SRS and design doc

Dec 20, 2026

Songerator is a desktop app that turns one long recording into a gapless, tagged album in Apple Music, with an MCP server so an AI can place the splits.

## How to use this doc with an AI coding agent

Hand the whole doc to the agent (Claude Code or similar) and build one milestone at a time. Requirements have IDs (FR-xx, NFR-xx), so you can say “implement FR-01 to FR-08” and check them against the acceptance tests at the end.

Rules for the agent:

- The SRS sections are the contract. If a design section conflicts with them, the SRS wins and the agent flags it.
- Never re-encode audio until the final export step. All editing is markers over the untouched source file.
- Every milestone ends with its acceptance tests passing, including the gapless test (AT-03).
- Ask before adding a dependency that is not in the tech stack table.

## 1. Purpose and scope

The app lets one user load a long audio file (a concert, DJ set, radio show), mark where each song starts, name the songs, and export them as separate tracks that play back with no gap and no click. Played in order, the album sounds exactly like the original file; only the track name changes. Each song can also be skipped to, or added to a playlist on its own.

In scope for v1:

- Desktop app for Windows 10 and 11, importing into the Apple Music app for Windows. Windows only: a macOS port is not planned.
- One source file per project, any format ffmpeg can decode (MP3, M4A, WAV, FLAC, MP4/MKV video audio).
- Manual marking, silence-based suggestions, export to Apple Lossless (ALAC) with full tags and cover art, import into Apple Music.
- A local MCP server so an AI client (Claude Desktop, Claude Code) can read the recording’s structure and propose or set markers.

Out of scope for v1: multitrack editing, effects, noise removal, uploading anywhere, streaming-service matching, mobile.

Definitions:

| Term | Meaning |
| --- | --- |
| Source | The original long audio file. Never modified. |
| Marker | A point in time where a new track starts. Stored as a sample index, not seconds. |
| Segment | The audio from one marker to the next marker (or to the end). Segments never overlap and never leave gaps. |
| Excluded segment | A segment marked “skip” (tuning, long silence). It is not exported, which is the only place a real gap can appear. |
| Gapless | Track N’s last sample is immediately followed by track N+1’s first sample on playback. |
| ALAC | Apple Lossless, the export codec. It adds no encoder padding, so it is gapless by construction. |

## 2. Functional requirements

| ID | Requirement |
| --- | --- |
| FR-01 | Open a source file by drag-and-drop or file picker. Decode it once to a cached waveform peaks file so reopening is instant. |
| FR-02 | Show a zoomable, scrollable waveform with a playhead. Clicking anywhere seeks there. Zoom from the whole file down to single-sample level. |
| FR-03 | Play, pause, and scrub (drag the playhead with audible scrubbing). Playback speed 0.5x to 2x without pitch change. |
| FR-04 | Add a marker at the playhead with one key (M). Drag markers to adjust. Delete with Backspace. Nudge with arrow keys (10 ms) and Shift+arrow (1 ms). |
| FR-05 | Snap each marker to the nearest zero crossing within 5 ms, on by default, toggle in settings (see NFR-02). |
| FR-06 | A track list panel shows every segment: number, title, start time, duration. Editing a title there edits the segment. Clicking a row seeks to it. |
| FR-07 | Mark any segment as excluded (not exported). |
| FR-08 | Album metadata: album title, album artist, year, genre, cover art (drag in an image). Per-track metadata: title, artist (defaults to album artist), comment. |
| FR-09 | “Suggest splits” runs silence and applause detection and shows suggested markers in a different color. The user accepts, moves, or rejects each one. |
| FR-10 | Import markers from a pasted tracklist with timestamps (“0:00 Intro”, “4:32 Song Two”), an Audacity labels file, or a CUE sheet. Export markers to the same formats. |
| FR-11 | Save and reopen a project file (JSON, see data model). Autosave every 30 s and on every marker change. Undo and redo for all marker and metadata edits. (Milestone 13 replaces autosave with Save / Save As, a prompt for unsaved changes and crash recovery; the project file becomes `.sgtr`.) |
| FR-12 | Export: write one ALAC .m4a per non-excluded segment, tagged with title, artist, album, album artist, track N of M, disc 1 of 1, year, genre, cover art, and the gapless-album flag. |
| FR-13 | Import the exported album into Apple Music automatically (see Apple Music import). Show success or the reason it failed. |
| FR-14 | Optional: also export one continuous file with chapter markers (M4B/M4A chapters) and a CUE sheet, for players that prefer that. |
| FR-15 | MCP server: an AI client can list projects, read analysis data, and propose or apply markers and titles (see MCP section). Every AI change is undoable and shown in the UI live. The user chooses how much the AI may do with a setting, “AI markers: Propose only / Apply directly”. It starts on Propose only and can be changed globally or per project. |
| FR-16 | Preview a boundary: play 3 s before and 3 s after any marker, to check it by ear. |

## 3. Non-functional requirements

The gapless rules are the heart of the app. A click or gap at a boundary comes from one of four causes, and each rule below removes one.

| ID | Requirement | Why |
| --- | --- | --- |
| NFR-01 | Sample-exact cuts. Decode the source once to PCM, cut by sample index, and check that the exported tracks’ sample counts add up exactly to the source’s (minus excluded segments). | A cut done in seconds can drop or repeat a sample, which clicks. |
| NFR-02 | Snap markers to a zero crossing (both channels near zero, same direction) within 5 ms. | A track played on its own then starts at silence instead of mid-wave, so it does not pop. Played in order, nothing changes. |
| NFR-03 | No fades or crossfades at internal boundaries. Apply a 10 ms fade only at the very start of the album, the very end, and on both sides of an excluded segment. | A fade at an internal boundary would be audible as a dip when listening straight through. |
| NFR-04 | Export to ALAC, never MP3 or AAC, in v1. Keep the source’s sample rate; 24-bit sources stay 24-bit, everything else 16-bit. Set the iTunes gapless flag on every track. | MP3 and AAC add encoder padding at each track’s edges, which is the classic gap. ALAC adds none. |
| NFR-05 | Never modify the source file. Exports go to a new folder. | The original is the only copy of a live recording. |
| NFR-06 | Open a 3-hour WAV and show a waveform within 10 s on a mid-range Windows laptop; reopening a project is under 2 s. | Concerts are long. |
| NFR-07 | Export a 2-hour, 20-track album in under 60 s. |  |
| NFR-08 | Works fully offline. The only network use is optional, user-triggered (e.g. the AI looking up a setlist). | Private recordings. |
| NFR-09 | The MCP server binds to stdio or 127.0.0.1 only and needs no account. | Nothing on the machine is exposed to the network. |
| NFR-10 | Every action has a keyboard shortcut; the app is usable without a mouse for marking. | Marking a 2-hour show is repetitive. |

## 4. Tech stack

One language (TypeScript) end to end, with ffmpeg doing all audio decoding and encoding. Electron is chosen over Tauri because the MCP SDK, the waveform library and the app all live in Node, so the AI agent never has to bridge two languages.

| Layer | Choice | Role |
| --- | --- | --- |
| App shell | Electron + electron-vite | Desktop window, menus, file dialogs; electron-builder makes the Windows installer (NSIS) |
| UI | React + TypeScript + Tailwind | Track list, metadata forms, settings |
| Waveform | wavesurfer.js v7 with the Regions and Timeline plugins | Zoomable waveform, markers as region edges, click to seek |
| Playback | Web Audio API (AudioContext) reading the cached WAV | Sample-accurate playback and boundary preview |
| Audio engine | ffmpeg + ffprobe, bundled via ffmpeg-static and ffprobe-static | Decode source to cache WAV, silence detection, ALAC encode, tags, cover art |
| Core logic | Plain TypeScript module in the main process, no UI imports | Project model, marker math, zero-crossing snap, export plan; unit-testable in isolation |
| Tag fallback | AtomicParsley (bundled AtomicParsley.exe) | Only if ffmpeg cannot set a tag correctly, e.g. the gapless flag |
| Apple Music bridge | Copy into Apple Music’s “Automatically Add to Music” watch folder | Adds the exported album to the library |
| MCP server | @modelcontextprotocol/sdk (TypeScript), stdio transport, launched as a second entry point of the same app | Lets an AI read analysis and set markers |
| App to MCP link | Local WebSocket on 127.0.0.1, random port written to a lock file | The MCP process talks to the running app so AI edits show up live |
| Tests | Vitest (core), Playwright (UI smoke tests) | Includes the automated gapless test |
| Later, optional | whisper.cpp | Rough transcription so the AI can recognise songs by lyrics and banter |

## 5. Architecture

*Diagram: Every edit goes through the core; only ffmpeg touches audio (architecture · 9 parts)*

The UI and the MCP server both edit the project through the core module, so AI changes show up live and share one undo history. Only ffmpeg reads or writes audio; the core hands it exact byte ranges from the cache.

## 6. Data model

A project is one JSON file (`*.csproj.json`) next to a cache folder. Times are stored as integer sample indices; seconds are only for display. Segments are derived from markers, never stored, so gaps and overlaps are impossible by construction.

```json
{
  "version": 1,
  "source": {
    "path": "C:/Users/you/Music/Recordings/show.m4a",
    "sha256": "…",
    "sampleRate": 48000,
    "channels": 2,
    "bitDepth": 16,
    "totalSamples": 414720000
  },
  "cache": { "wav": "cache/source.wav", "peaks": "cache/peaks.json", "analysis": "cache/analysis.json" },
  "album": {
    "title": "Live at the Lantern Room",
    "albumArtist": "Some Band",
    "year": 2026,
    "genre": "Rock",
    "coverArt": "cover.jpg"
  },
  "markers": [
    { "id": "m1", "sample": 0, "title": "Intro", "artist": null, "excluded": false, "origin": "user" },
    { "id": "m2", "sample": 13056480, "title": "Song Two", "artist": null, "excluded": false, "origin": "ai" }
  ],
  "suggestions": [
    { "sample": 26100000, "reason": "silence 1.8s", "confidence": 0.72, "origin": "detector" }
  ],
  "settings": { "snapToZeroCrossing": true, "snapWindowMs": 5, "edgeFadeMs": 10, "aiMarkerMode": "propose" }
}
```

Invariants the core module enforces on every change:

1. The first marker is always at sample 0.
2. Markers are sorted and unique; two markers can’t be closer than 1 second.
3. Segment i runs from marker i to marker i+1 (the last one to `totalSamples`).
4. `origin` records who placed a marker (user, ai, detector, import) so the UI can colour them and undo can group AI edits.

## 7. Audio pipeline

The source is decoded exactly once into a PCM WAV cache; every later step reads byte ranges from that cache, which is what makes cuts sample-exact.

On open:

1. `ffprobe` the source for sample rate, channels, bit depth, duration.
2. Decode to the cache: `ffmpeg -i <source> -map 0:a:0 -c:a pcm_s16le cache/source.wav` (use `pcm_s24le` for 24-bit sources). Record `totalSamples` from the WAV header, not from ffprobe’s duration.
3. Stream the WAV once to build `peaks.json` (min/max per 256 samples, plus coarser levels for zooming) and an RMS envelope (one value per 50 ms) for analysis.
4. Run `ffmpeg -i cache/source.wav -af silencedetect=noise=-40dB:d=1.0 -f null -` and parse its output into silence ranges. Store these with the envelope in `analysis.json`.

On marker placement: read a 10 ms window around the marker from the WAV, find the nearest sample where both channels cross zero in the same direction, move the marker there.

On export, for each non-excluded segment:

1. Read its byte range from the WAV: `offset = 44 + startSample × channels × bytesPerSample` (parse the real header size, don’t assume 44).
2. If the segment borders the album start, album end or an excluded segment, apply a 10 ms linear fade on that edge only, in memory. Otherwise pass the bytes through untouched.
3. Pipe the bytes into ffmpeg: `ffmpeg -f s16le -ar 48000 -ac 2 -i pipe:0 -i cover.jpg -map 0:a -map 1:v -c:a alac -c:v copy -disposition:v attached_pic -metadata title="…" -metadata artist="…" -metadata album="…" -metadata album_artist="…" -metadata track=3/12 -metadata disc=1/1 -metadata date=2026 -metadata genre="…" -metadata gapless_playback=1 "03 Song Three.m4a"`.
4. Verify the gapless flag with `AtomicParsley <file> -t`. If `pgap` is missing, set it with `AtomicParsley <file> --gapless true --overWrite`.

After export, verify: decode every exported file back to PCM, concatenate them, and compare sample count and a hash against the same included ranges of the cache WAV (ignoring the faded edges). A mismatch fails the export with a clear error. This check is also acceptance test AT-03.

File names: `NN Title.m4a`, with characters Windows forbids (\\ / : \* ? “ < > |) replaced by a dash, trailing dots and spaces trimmed, and the full path kept under 260 characters, inside `Album Artist/Album Title/`.

## 8. Apple Music import

The app copies the finished album into Apple Music’s “Automatically Add to Music” folder, which Apple Music watches and imports from by itself. No scripting of Apple Music is needed on Windows.

1. On first run, find the watch folder: search under `%USERPROFILE%\Music` for a folder named “Automatically Add to Music”. If none or several turn up, ask the user to pick it once and save the path in settings. Apple Music shows its Media folder under Settings → Files.
2. After export, copy (never move) the album’s .m4a files into the watch folder. The export folder stays as the user’s own copy.
3. Watch for up to 30 s. Files vanish from the watch folder when Apple Music takes them. Any file that lands in the sibling “Not Added” folder was rejected: show its name and the likely cause.
4. If Apple Music isn’t running, say the album will appear the next time it opens.

Fallback: if the watch folder can’t be found or rejects the files, open the export folder in File Explorer and tell the user to drag the files into the Apple Music window. iTunes is not supported.

Notes for the agent:

- The gapless flag (`pgap`) travels inside each file, so nothing has to be set in Apple Music after import.
- Syncing to an iPhone with “Convert higher bit rate songs to AAC” turned on can reintroduce gaps. The export summary should say so in one line.
- Never write to the Music library database directly.
- Test with a path containing spaces and non-English characters; Windows path bugs show up here first.

## 9. MCP server

The AI can’t listen to audio, so the server gives it the evidence a human uses by eye and ear, turned into numbers and text: silences, loudness, applause, and later a rough transcript. The AI combines that with a setlist it looks up itself and proposes markers, which the user reviews.

Tools exposed:

| Tool | Input | Returns |
| --- | --- | --- |
| `list_projects` | none | Open and recent projects: id, name, duration |
| `get_project` | projectId | Album metadata, markers with titles and times, settings |
| `get_analysis` | projectId, optional time range | Silence ranges, RMS envelope downsampled to 1 value/s, applause-like ranges (loud + noisy + no pitch), detector suggestions |
| `get_loudness_window` | projectId, start, end, resolution | Fine RMS values for a short range, to place a marker precisely |
| `get_transcript` (v2) | projectId, optional range | whisper.cpp segments with timestamps, for recognising songs and stage banter |
| `propose_markers` | projectId, list of {time, title, reason} | Adds them as suggestions in the UI; nothing changes until the user accepts |
| `set_markers` | projectId, full marker list, `replace: true` | Applies directly, as one undoable step. Only allowed when the user has set AI markers to Apply directly; otherwise it returns an error telling the AI to use propose\_markers |
| `set_metadata` | projectId, album and/or per-track fields | Updates titles, artist, year |
| `preview_export` | projectId | The track list as it would be exported, with durations, for the AI to sanity-check |

Tools the server never exposes: export, Apple Music import, file deletion. The user presses Export.

Typical AI flow: get\_project → the AI searches the web for that show’s setlist → get\_analysis → match setlist songs to the gaps and applause between them → propose\_markers with titles → the user reviews in the app.

The MCP process is started by the AI client (`songerator --mcp`). It connects to the running app over the local WebSocket from the tech stack; if the app is not running, it reads and writes the project file directly and the app reloads it on next open.

Example Claude Desktop config on Windows, in `%APPDATA%\Claude\claude_desktop_config.json` (the path is electron-builder’s default per-user install location):

```json
{ "mcpServers": { "songerator": { "command": "C:\\Users\\<you>\\AppData\\Local\\Programs\\Songerator\\Songerator.exe", "args": ["--mcp"] } } }
```

## 10. UI layout and shortcuts

One window, three areas: a toolbar on top (open, save, suggest splits, export), the waveform across the middle with an overview strip above it, and a split bottom panel with the track list on the left and album metadata plus cover art on the right. User markers are solid lines, AI markers a second colour, detector suggestions dashed until accepted.

| Key | Action |
| --- | --- |
| Space | Play / pause |
| M | Add marker at playhead |
| Tab / Shift+Tab | Jump to next / previous marker |
| ← → | Nudge selected marker 10 ms |
| Shift+← → | Nudge 1 ms |
| P | Preview boundary (3 s either side of selected marker) |
| Enter | Rename selected track |
| X | Toggle excluded on selected segment |
| A / R | Accept / reject selected suggestion |
| + / − | Zoom in / out |
| J / K / L | Back 5 s / pause / forward 5 s |
| Ctrl+Z, Ctrl+Y | Undo / redo |
| Ctrl+E | Export |

## 11. Milestones

1. Core module only, no UI: load a WAV, markers, invariants, zero-crossing snap, export plan, ALAC export from the command line. Passes AT-01 to AT-04.
2. Electron shell: open file, waveform, playback, add/drag/delete markers, track list, save project. Passes AT-05, AT-06.
3. Metadata, cover art, full export from the UI, Apple Music import through the watch folder. Passes AT-07, AT-08.
4. Suggest splits (silence detection), tracklist/CUE/Audacity import and export. Passes AT-09.
5. MCP server and live link to the app. Passes AT-10.
6. Windows installer with electron-builder (NSIS), chapters export (FR-14).
7. whisper.cpp transcript (Lyrics…, `get_transcript`), applause detection, link import via yt-dlp, chapters as .m4a/.m4b. Optional tools download on first use with the user's consent.
8. Cleanup for open source: GPL-3.0-or-later license, ESLint + Prettier, refactoring (App.tsx, main process, typed IPC), docs/ARCHITECTURE.md and CONTRIBUTING.md. (A macOS port was dropped: not planned.) Then a single-responsibility refactor: Session feature classes behind EditContext, IPC per feature, MCP queries/edits split, waveform painters.
9. Jam mode: beats, downbeats (time signature, tempo) and chords from local neural models (Beat This!, LV-Chordia) with ONNX Runtime on the CPU or a GPU through DirectML, whichever is faster per model; a play-along grid that follows the playhead, with transpose, capo, simple chords and spelling. Models download on first use with consent.
10. Catalogue: link tracks to MusicBrainz recordings (the user confirms each); match a concert's tracks in order against its setlist.fm setlist (needs the user's free API key), so confident matches anchor uncertain ones; live-only songs keep their own titles.
11. Stems: separate chosen songs into vocals, drums, bass, guitar, keys and other with a local model (HT-Demucs 6-stem, MIT); mute, solo and set the volume of each while listening and in Jam mode; export each stem and the current mix as ALAC. The source file is never changed; stems live in the project's cache and can be deleted.

Milestones 12 to 16 come from testing the first release (Dec 2026).

12. Responsiveness and the playback engine: the player owns one frame clock that everything following the playhead subscribes to (no other UI loops); the waveform is repainted only when what it shows changes, and the playhead moves over it without a repaint. Editing album details while playing is smooth. Passes AT-11.
13. Library and project files. Two ways in, chosen on a start screen: **Listen** (open a recording and experience it: lyrics, chords, instruments; nothing to name or save) and **Make an album** (split, name, export). What the app works out from a recording (decoded audio, waveform, loudness analysis, transcript, chords, stems) lives in a library in the app's data folder, keyed by the audio's fingerprint, so it is found again from any copy of the file; settings show its size and can clear it. Only the user's work is a file: an album project is a small `.sgtr` (JSON: the recording's path and fingerprint, markers, titles, album details, links, settings). An album starts untitled; Ctrl+S saves (asking where the first time), Save As; closing or opening another with unsaved changes asks Save / Don't save / Cancel; a hidden autosave is kept only to recover after a crash. Double-clicking a `.sgtr` opens it. Going from Listen to Make an album asks once what the recording is (a setlist.fm show, or a typed name), and everything already worked out comes along. Old `.csproj.json` projects still open and are saved as `.sgtr`. Passes AT-12, AT-13.
14. Design: one design language (colour, type, spacing and component tokens) with icons (Lucide, ISC) instead of words like "Play"; panels resized by dragging their edges, remembered; a timeline that works like a video editor's (Ctrl+wheel zooms at the pointer, dragging the ruler scrubs, M splits at the playhead and Shift+M at the pointer, keys to jump between splits); Listen shows chords like Chordify: the current chord large, the next few coming up on a strip that moves with the beat, not the whole song as a grid. Passes AT-14.
15. Identify: each song has an Identify button that opens a search box; it searches MusicBrainz only when Enter is pressed, and choosing a result sets the title, artist and catalogue link. The whole concert can still be matched against its setlist.fm setlist. Matching songs by their transcribed lyrics becomes a hint, not the main way. Passes AT-15.
16. Jam accuracy: a key marks where "1" is, shifting the song's bars to match (remembered); chords of a separated song are found from its instruments without vocals and drums; the bar placement is checked against a real live recording. Passes AT-16.

## 12. Acceptance tests

| ID | Test | Pass when |
| --- | --- | --- |
| AT-01 | Generate a 60 s sine sweep at 48 kHz, put markers at 10.0 s and 33.3 s, export | 3 files whose sample counts sum to exactly 2,880,000 |
| AT-02 | Same file, snap on | Every marker sits on a sample where both channels change sign, within 5 ms of where it was placed |
| AT-03 | Decode all exported tracks, concatenate, compare with the source | Identical samples, apart from the 10 ms album-start and album-end fades |
| AT-04 | Source is an MP3 | Export is still ALAC, and AT-03 holds against the decoded cache |
| AT-05 | Open a 3-hour WAV | Waveform visible in under 10 s; reopen in under 2 s |
| AT-06 | Add 20 markers, undo 20 times, redo 20 times | State matches after each step; the project file matches the UI |
| AT-07 | Inspect an exported file with AtomicParsley | Title, artist, album, album artist, track N/M, year, genre, cover art and pgap are all set |
| AT-08 | Export and import on Windows | Album appears in Apple Music with correct order and cover; played through, no audible gap or click at any boundary (listening test) |
| AT-09 | Paste a tracklist with 12 timestamps | 12 markers with titles, snapped |
| AT-10 | From Claude Desktop, ask it to split a test recording that has known silences | Proposed markers appear in the app within 2 s and land within 1 s of the true boundaries |
| AT-11 | Play a 20-minute recording with 20 splits; meanwhile type an album artist, zoom and scroll (also at single-sample zoom) | 95 % of frames under 40 ms in each case; the shown time changes on more than 100 frames in 4 s; playback never stops |
| AT-12 | Open a recording in Listen, then Make an album from it; name it; close the window | Listen asked for nothing; closing asks to save; after saving, the `.sgtr` is under 1 MB and reopening it restores markers, titles, album details, transcript and chords without recomputing them |
| AT-13 | Open an old `.csproj.json` project; open the same recording from a copy in another folder | Both open with their work; the copy finds the library's cached analysis (no re-decode) |
| AT-14 | Resize the panels and restart; split at the pointer with Shift+M; drag the ruler | Sizes are kept; the marker is at the pointer's time; dragging the ruler moves the playhead |
| AT-15 | Identify a song by typing its name and pressing Enter | One request per Enter, none while typing; choosing a result sets title, artist and link as one undo step |
| AT-16 | Analyse a song whose bars start on beat 3, press the "this is 1" key on the real downbeat | Every bar line moves to the real downbeats and stays there after reopening |

## 13. Open questions

- Should excluded segments (tuning, long breaks) be an option at all, given they break the “sounds like one file” goal?
- Is an AAC export (smaller files) worth adding later? It needs encoder-delay metadata to stay gapless, so it is deliberately left out of v1.
