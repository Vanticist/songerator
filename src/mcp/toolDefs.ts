/**
 * The MCP tools an AI client sees: names, descriptions and JSON input schemas. Each maps to a
 * ProjectOps operation (src/mcp/service.ts). Descriptions are written for the AI to read.
 */

const projectId = {
  type: 'string',
  description: 'The projectId from list_projects (the project file path). The project name also works when it is unique.',
} as const;

export const TOOLS = [
  {
    name: 'list_projects',
    op: 'listProjects',
    description:
      'List Songerator projects: the one open in the app (openInApp: true), recent ones and those in the projects folder. ' +
      'Each project is one long recording (a concert, DJ set, radio show) being split into an album of gapless tracks.',
    inputSchema: { type: 'object', properties: {} },
    readOnly: true,
  },
  {
    name: 'get_project',
    op: 'getProject',
    description:
      'Album details, tracks (each starts at a marker; track 1 always starts at 0 s), pending suggestions and settings. ' +
      'Per track: its MusicBrainz recording if the user linked one, and whether chords (get_chords) and stems exist; ' +
      'album.setlist is the setlist.fm show the user matched, if any. ' +
      'aiMarkerMode says whether set_markers is allowed ("apply") or only propose_markers ("propose").',
    inputSchema: { type: 'object', properties: { projectId }, required: ['projectId'] },
    readOnly: true,
  },
  {
    name: 'get_analysis',
    op: 'getAnalysis',
    description:
      'What the recording sounds like, as numbers, since you cannot listen to it: loudness once per second (dBFS), silent gaps, ' +
      "applause-like ranges (loud broadband noise without pitch) and the app's own split suggestions. Typical flow: get_project, look up the " +
      "show's setlist, get_analysis, match songs to the gaps/applause between them, then propose_markers with titles. " +
      'For a quiet-room recording the defaults work; for a live recording with crowd noise try thresholdDb -30 and minSilenceSec 0.5.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId,
        start: { type: 'number', description: 'Range start in seconds (default 0)' },
        end: { type: 'number', description: 'Range end in seconds (default: end of the recording)' },
        thresholdDb: { type: 'number', description: 'Silence threshold in dBFS (default: the project setting, -40)' },
        minSilenceSec: { type: 'number', description: 'Minimum silence length in seconds (default: the project setting, 1.0)' },
      },
      required: ['projectId'],
    },
    readOnly: true,
  },
  {
    name: 'get_loudness_window',
    op: 'getLoudnessWindow',
    description:
      'Fine loudness (dBFS) for a short range, to place a split precisely: e.g. the last note fading out, or the first note after applause. ' +
      'At most 120 s per call.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId,
        start: { type: 'number', description: 'Seconds' },
        end: { type: 'number', description: 'Seconds' },
        resolutionMs: { type: 'number', description: 'Milliseconds per value (default 10, 1 to 1000)' },
      },
      required: ['projectId', 'start', 'end'],
    },
    readOnly: true,
  },
  {
    name: 'get_transcript',
    op: 'getTranscript',
    description:
      'What is sung and said in the recording, as timed text from speech recognition (if the user has made a transcript in the app). ' +
      'Use it to recognise songs by their lyrics and to catch stage announcements like "this next song is called …". ' +
      'Each segment says which current track it falls in.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId,
        start: { type: 'number', description: 'Range start in seconds (default 0)' },
        end: { type: 'number', description: 'Range end in seconds (default: the end)' },
      },
      required: ['projectId'],
    },
    readOnly: true,
  },
  {
    name: 'get_chords',
    op: 'getChords',
    description:
      "One track's tempo, time signature and chords, bar by bar, if the user has analysed it in the app's Jam mode " +
      '(local neural models; the AI cannot start it). Each bar lists the chord on every beat. Chord names are as a guitarist reads ' +
      'them (C, Am, G7, F/A); "N" means no chord (drums only, talk, silence). Useful to tell versions apart or to help the user play along.',
    inputSchema: {
      type: 'object',
      properties: { projectId, track: { type: 'number', description: 'Track number, from 1' } },
      required: ['projectId', 'track'],
    },
    readOnly: true,
  },
  {
    name: 'propose_markers',
    op: 'proposeMarkers',
    description:
      'Propose where tracks start, with titles. They appear in the app as suggestions; nothing changes until the user accepts them. ' +
      'Give the start of every track after the first (track 1 always starts at 0 s; name it with set_metadata). ' +
      'Replaces earlier suggestions unless replace is false. Proposals within 1 s of an existing marker are skipped and reported.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId,
        markers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              time: { type: 'number', description: 'Track start in seconds from the beginning of the recording' },
              title: { type: 'string', description: 'Song title' },
              reason: { type: 'string', description: 'Short evidence shown to the user, e.g. "silence 2.1 s after applause"' },
              confidence: { type: 'number', description: '0 to 1' },
            },
            required: ['time'],
          },
        },
        replace: { type: 'boolean', description: 'Replace existing suggestions (default true)' },
      },
      required: ['projectId', 'markers'],
    },
  },
  {
    name: 'set_markers',
    op: 'setMarkers',
    description:
      'Set the track markers directly, as one undoable step: with replace true (the default) the list becomes all the markers ' +
      '(a marker at 0 s is kept). Only allowed when the user has set "AI markers: Apply directly"; otherwise it fails and you should use propose_markers.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId,
        markers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              time: { type: 'number', description: 'Track start in seconds' },
              title: { type: 'string' },
              artist: { type: 'string', description: 'Only when it differs from the album artist' },
              excluded: { type: 'boolean', description: 'Leave this segment out of the export (tuning, long breaks)' },
            },
            required: ['time'],
          },
        },
        replace: { type: 'boolean', description: 'Replace all markers (default true); false adds to them' },
      },
      required: ['projectId', 'markers'],
    },
  },
  {
    name: 'set_metadata',
    op: 'setMetadata',
    description:
      'Set album details and per-track titles, artists, comments or exclusion, as one undoable step. Tracks are addressed by number ' +
      '(from 1, as in get_project) or markerId. Cover art can only be set by the user.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId,
        album: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            albumArtist: { type: 'string' },
            year: { type: 'integer' },
            genre: { type: 'string' },
          },
        },
        tracks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              track: { type: 'integer', description: 'Track number from 1' },
              markerId: { type: 'string' },
              title: { type: 'string' },
              artist: { type: ['string', 'null'] },
              comment: { type: ['string', 'null'] },
              excluded: { type: 'boolean' },
            },
          },
        },
      },
      required: ['projectId'],
    },
  },
  {
    name: 'preview_export',
    op: 'previewExport',
    description:
      'The album as it would be exported: folder, file names, track numbers and durations, plus warnings (untitled, very short or very long tracks). ' +
      'Use it to sanity-check your work. Only the user can export.',
    inputSchema: { type: 'object', properties: { projectId }, required: ['projectId'] },
    readOnly: true,
  },
] as const;

/** A friendly name for notices in the app, e.g. "Claude". */
