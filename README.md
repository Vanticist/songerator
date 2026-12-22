# Songerator

A Windows desktop app that turns one long recording (a concert, DJ set or radio show) into a
gapless, tagged album in Apple Music. Mark where each song starts, name the songs, and export:
played in order, the album sounds exactly like the original file, but every song can be skipped
to or added to a playlist on its own.

- **Sample-exact and gapless.** The source is decoded once; cuts are made on sample indices and
  snapped to zero crossings. Export is Apple Lossless (ALAC) with the iTunes gapless flag, and
  every exported file is decoded again and compared with the original, sample by sample.
- **Fast marking.** Zoomable waveform down to single samples, keyboard shortcuts for everything
  (press `?` in the app), boundary preview, undo for every edit, albums saved as one small `.sgtr` file (with crash recovery).
- **Help with the splits.** Suggestions from silences between songs; import a pasted tracklist,
  a CUE sheet or Audacity labels; or let an AI client such as Claude propose splits with song
  titles through the built-in [MCP server](docs/MCP.md). You accept or reject each one.
- **Open a link.** Paste a YouTube (or other site) link: the audio is downloaded with
  [yt-dlp](https://github.com/yt-dlp/yt-dlp), and the title, year, cover and chapters (or a
  tracklist in the description) fill in the project.
- **Lyrics.** Speech recognition ([whisper.cpp](https://github.com/ggml-org/whisper.cpp), on
  this computer) writes down what is sung in each track. "Identify songs online" then searches
  [LRCLIB](https://lrclib.net) and keeps the song whose lyrics match what was heard, preferring
  the album artist's version (a cover played at one band's show is credited to that band, not to the original artist). You
  review every title before it is applied. Or look a line up, or let an AI read the transcript.
- **Jam along.** Press Ctrl+J: neural models running on this computer find the beats, the bars
  and the chords ([Beat This!](https://github.com/CPJKU/beat_this) and
  [LV-Chordia](https://github.com/openmirlab/lv-chordia)), and the song under the playhead is
  shown as bars of chords that follow the music, with tempo, time signature, transpose, capo
  and simple major/minor chords. A graphics card (NVIDIA, AMD or Intel, through DirectML) is
  used for each model when it is faster than the processor; the app times both once.
  Analysing takes a while, so you pick the songs (or just the one playing); talk and tuning
  between songs is skipped, and songs already done are kept.
- **Stems.** Press Ctrl+T to separate the songs you choose into vocals, drums, bass, guitar,
  keys and the rest ([HT-Demucs](https://github.com/facebookresearch/demucs), on this computer),
  then mute, solo or turn them up while you listen or jam along, and export each instrument (or
  your mix, e.g. the song without its guitar) as ALAC.
- **Catalogue.** Press Ctrl+K to find the show on [setlist.fm](https://www.setlist.fm) (with
  your own free API key) and title the tracks from its setlist, in order: tracks whose title or
  lyrics match anchor the rest, so an unknown song between two known ones is filled in (marked
  "by order" for you to check). Link tracks to recordings on
  [MusicBrainz](https://musicbrainz.org), studio or live; songs only ever played live keep
  your own titles.
- **Straight into Apple Music** through its "Automatically Add to Music" folder, with cover
  art, track numbers, album artist, year and genre. Optionally also one file with chapters
  (`.m4a`, or `.m4b` for audiobook players that remember your place) and a CUE sheet.
- **Your recording stays yours.** The source file is never modified, and nothing is uploaded.
  The app only goes online when you open a link, agree to download a tool, click "Look up",
  or click "Identify songs online" (which sends a few repeated phrases per track and the album
  artist to lrclib.net).

## Install

Download `Songerator Setup <version>.exe` and run it. It installs for the current user
(no admin rights) into `%LOCALAPPDATA%\Programs\Songerator`. The installer is not
code-signed yet, so Windows SmartScreen may warn about an unrecognised app ("More info" → "Run
anyway").

Apple Music for Windows (or iTunes) should be installed for the automatic import; without it
the album is still exported and the folder opens so you can add it yourself.

## Use

1. Drop a recording on the window (MP3, M4A, WAV, FLAC, or a video file).
2. Mark the start of each song: play, press **M**. Or use **Suggest…** (Ctrl+G) to find the
   gaps, **Markers…** (Ctrl+I) to paste a tracklist, or **Lyrics…** (Ctrl+Shift+L) to see
   what is sung in each track.
3. Name the tracks in the list (**Enter** renames), fill in the album and drop a cover image.
4. **Export…** (Ctrl+E).

Projects are saved in `Documents\Songerator`; exports go to `Music\Songerator`
unless you choose another folder in the export window.

Tip: syncing to an iPhone with "Convert higher bit rate songs to AAC" turned on re-encodes the
tracks and can bring small gaps back.

## Build from source

Requires Node.js 22 or later on Windows.

```
npm install
npm run dev          # run with hot reload
npm run check        # typecheck, lint, format check, unit tests
npm run test:e2e     # build and run the app tests (Playwright + Electron)
npm run dist         # build the installer into release/
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains the rules the code depends on and how to make common
changes; [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how it fits together;
[docs/SPEC.md](docs/SPEC.md) is the requirements document.

### Layout

- `src/core`: everything audio and project related, with no Electron imports: decoding,
  waveform peaks, markers and their rules, snapping, export and verification, analysis, lyrics,
  Apple Music import, marker files. Used by the app, the MCP server and the CLI.
- `src/main`: Electron main process: window, menu, dialogs, IPC to the UI.
- `src/preload`, `src/shared`: the `window.api` bridge and its types.
- `src/renderer`: the React UI: waveform canvas, track list, album panel, dialogs.
- `src/mcp`: the MCP server for AI clients and its live link to the running app.
- `src/cli`: a command-line splitter (`npm run build:cli`, then `npm run split -- --help`).
- `tests`, `e2e`: unit tests and app tests, including the acceptance tests from the spec.

## Third-party software

The app bundles [FFmpeg](https://ffmpeg.org) (via `ffmpeg-static` and `ffprobe-static`) for all
decoding and encoding; its license is installed alongside the app in `resources\licenses`.

Optional tools are downloaded only when a feature needs them and you agree, checked against a
SHA-256 hash, and kept in `%APPDATA%\Songerator\tools` (the app shows their size and can
remove them):

| Tool                       | Used for  | Source                                                            |
| -------------------------- | --------- | ----------------------------------------------------------------- |
| yt-dlp                     | Open link | Latest GitHub release, checked against its published SHA2-256SUMS |
| whisper.cpp (build b5907)  | Lyrics    | GitHub release `whisper-bin-x64.zip`, pinned hash                 |
| Whisper base / small model | Lyrics    | Hugging Face `ggerganov/whisper.cpp`, pinned hashes               |
| Beat This! model (MIT)     | Jam       | Hugging Face `musetric/beat-this-onnx`, pinned hashes             |
| LV-Chordia model (MIT)     | Jam       | Hugging Face `openmirlab/lv-chordia-onnx`, pinned hashes          |
| HT-Demucs 6-stem (MIT)     | Stems     | Hugging Face `adowu/htdemucs-6s-onnx`, pinned hash                |

Jam mode runs the models with [ONNX Runtime](https://onnxruntime.ai) (MIT) and uses libsoxr
(LGPL-2.1-or-later, as WebAssembly from `wasm-audio-resampler`); see
[licenses/THIRD_PARTY.md](licenses/THIRD_PARTY.md), which is also installed with the app.

Respect the terms of the sites you download from and the rights of the performers.

## License

Songerator is free software under the [GNU General Public License v3](LICENSE) or later.
