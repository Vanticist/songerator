# Connecting an AI (MCP server)

Songerator includes an MCP server so an AI client such as Claude Desktop or Claude Code
can read a recording's structure (silences, applause, loudness) and propose track splits with
titles. Proposals appear in the app as cyan dashed suggestions; nothing changes until you
accept them (Tab to step through, A accept, R reject, Shift+A accept all).

The server only talks over stdio and 127.0.0.1 and needs no account. It cannot export, add to
Apple Music or delete files.

## Setup

With the app installed (per-user, the default), Claude Desktop's config file
`%APPDATA%\Claude\claude_desktop_config.json` needs:

```json
{
  "mcpServers": {
    "songerator": {
      "command": "C:\\Users\\<you>\\AppData\\Local\\Programs\\Songerator\\Songerator.exe",
      "args": ["--mcp"]
    }
  }
}
```

Claude Code:

```
claude mcp add songerator -- "%LOCALAPPDATA%\Programs\Songerator\Songerator.exe" --mcp
```

### From a development checkout

Build once (`npm run build`), then use Electron with the project folder instead of the exe:
command `<checkout>\node_modules\electron\dist\electron.exe`, args `["<checkout>", "--mcp"]`.

## Using it

Open the recording in Songerator, then ask the AI something like:

> Split the recording open in Songerator into tracks. It's <band> live at <venue> on <date>;
> look up the setlist and propose markers with song titles.

The status bar's **AI markers** setting controls what the AI may do with a project:
**Propose only** (the default) or **Apply directly**, which lets it replace all markers in one
step (Ctrl+Z still undoes it). Titles and album details can always be set by the AI, as one
undoable step each.

If the app is closed, the AI edits the project file instead and you see its suggestions next
time you open the project.

## Tools

| Tool                  | What it does                                                                     |
| --------------------- | -------------------------------------------------------------------------------- |
| `list_projects`       | Projects: the one open in the app, and those in Documents\Songerator             |
| `get_project`         | Album details, tracks (with links, chords/stems done), suggestions, AI mode      |
| `get_analysis`        | Loudness once per second, silences, applause-like ranges, detector suggestions   |
| `get_loudness_window` | Fine loudness for up to 120 s, to place a split precisely                        |
| `get_transcript`      | Timed lyrics and stage talk (when a transcript was made with Lyrics… in the app) |
| `get_chords`          | One track's tempo, time signature and chords per bar (after Jam in the app)      |
| `propose_markers`     | Suggestions with titles, for you to review                                       |
| `set_markers`         | Replace the markers (only with "Apply directly")                                 |
| `set_metadata`        | Album title, artist, year, genre; track titles, artists, comments, skip          |
| `preview_export`      | The album as it would be exported, with warnings                                 |
