/**
 * Marker import/export (FR-10): pasted tracklists, Audacity label files and CUE sheets.
 * Pure text in, text out: no file system access, so the renderer could use it too.
 */
import { formatTime } from './time.js';
import type { AlbumInfo, Marker } from './model.js';

export interface ImportedMarker {
  seconds: number;
  title: string;
  artist?: string;
  excluded?: boolean;
}

export interface ParseResult {
  markers: ImportedMarker[];
  /** Album fields found (CUE TITLE / PERFORMER / REM DATE / REM GENRE). */
  album: Partial<Pick<AlbumInfo, 'title' | 'albumArtist' | 'year' | 'genre'>>;
  /** Lines that could not be read, with their line number (1-based). */
  skipped: { line: number; text: string }[];
  format: MarkerFormat;
}

export type MarkerFormat = 'tracklist' | 'audacity' | 'cue';

// ---- tracklist ------------------------------------------------------------------------

// h:mm:ss, m:ss or mm:ss, optional fraction; bracketed or not.
const TIME = /(?<![\d:.])(\d{1,2}:)?(\d{1,3}):(\d{2})(?:[.,](\d{1,3}))?(?![\d:])/;

function timeToSeconds(m: RegExpExecArray): number {
  const h = m[1] ? Number(m[1].slice(0, -1)) : 0;
  const min = Number(m[2]);
  const sec = Number(m[3]);
  const frac = m[4] ? Number(`0.${m[4]}`) : 0;
  return h * 3600 + min * 60 + sec + frac;
}

/** Clean a title: drop list numbers, separators and empty brackets left around the timestamp. */
function cleanTitle(text: string): string {
  return text
    .replace(/[[(]\s*[\])]/g, ' ') // "[]" or "()" left after removing "[04:32]"
    .replace(/^\s*(?:\d{1,3}\s*[.)]|#\d{1,3})\s+/, '') // "1. ", "01) ", "#3 "
    .replace(/^[\s\-–—|:.]+|[\s\-–—|:]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Parse a pasted tracklist: one track per line with a timestamp anywhere in the line,
 * e.g. "0:00 Intro", "4:32 - Song Two", "1. [04:32] Song Two", "Song Two 4:32", "1:02:03 Encore".
 * Lines without a timestamp (headings, blank lines) are skipped.
 */
export function parseTracklist(text: string): ParseResult {
  const markers: ImportedMarker[] = [];
  const skipped: ParseResult['skipped'] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const m = TIME.exec(line);
    if (!m) {
      skipped.push({ line: i + 1, text: line });
      return;
    }
    const seconds = timeToSeconds(m);
    const title = cleanTitle(line.slice(0, m.index) + ' ' + line.slice(m.index + m[0].length));
    markers.push({ seconds, title });
  });
  return { markers, album: {}, skipped, format: 'tracklist' };
}

export function writeTracklist(markers: readonly Marker[], sampleRate: number): string {
  const long = markers.some((m) => m.sample / sampleRate >= 3600);
  return (
    markers
      .map((m) => {
        const s = Math.floor(m.sample / sampleRate);
        const h = Math.floor(s / 3600);
        const mm = Math.floor((s % 3600) / 60);
        const ss = String(s % 60).padStart(2, '0');
        const t = long ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
        return `${t} ${m.title}`.trimEnd();
      })
      .join('\n') + '\n'
  );
}

// ---- Audacity labels ------------------------------------------------------------------

/** Audacity label track export: "start<TAB>end<TAB>label" in seconds; spectral lines start with "\". */
export function parseAudacityLabels(text: string): ParseResult {
  const markers: ImportedMarker[] = [];
  const skipped: ParseResult['skipped'] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim() || raw.startsWith('\\')) return;
    const parts = raw.split('\t');
    const start = Number(parts[0]?.replace(',', '.'));
    if (parts.length < 2 || !Number.isFinite(start) || start < 0) {
      skipped.push({ line: i + 1, text: raw.trim() });
      return;
    }
    markers.push({ seconds: start, title: (parts.slice(2).join('\t') ?? '').trim() });
  });
  return { markers, album: {}, skipped, format: 'audacity' };
}

/** Point labels at each marker, with 6 decimals like Audacity writes. */
export function writeAudacityLabels(markers: readonly Marker[], sampleRate: number): string {
  return markers.map((m) => `${(m.sample / sampleRate).toFixed(6)}\t${(m.sample / sampleRate).toFixed(6)}\t${m.title}`).join('\n') + '\n';
}

// ---- CUE sheet ------------------------------------------------------------------------

const CUE_FPS = 75;

function unquote(s: string): string {
  const t = s.trim();
  return t.startsWith('"') && t.endsWith('"') && t.length >= 2 ? t.slice(1, -1).replace(/\\"/g, '"') : t;
}

/** Parse a CUE sheet for one file: TRACK / TITLE / PERFORMER / INDEX 01 mm:ss:ff, plus album fields. */
export function parseCue(text: string): ParseResult {
  const markers: ImportedMarker[] = [];
  const album: ParseResult['album'] = {};
  const skipped: ParseResult['skipped'] = [];
  let current: { title: string; artist?: string; seconds?: number } | null = null;
  const flush = () => {
    if (current && current.seconds !== undefined) {
      markers.push({ seconds: current.seconds, title: current.title, ...(current.artist ? { artist: current.artist } : {}) });
    }
  };
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const [cmd = '', ...rest] = line.split(/\s+/);
    const arg = line.slice(cmd.length).trim();
    switch (cmd.toUpperCase()) {
      case 'TRACK':
        flush();
        current = { title: '' };
        break;
      case 'TITLE':
        if (current) current.title = unquote(arg);
        else album.title = unquote(arg);
        break;
      case 'PERFORMER':
        if (current) current.artist = unquote(arg);
        else album.albumArtist = unquote(arg);
        break;
      case 'INDEX': {
        const m = /^(\d+)\s+(\d+):(\d{2}):(\d{2})$/.exec(arg);
        if (!m || !current) {
          skipped.push({ line: i + 1, text: line });
          break;
        }
        // INDEX 01 is where the track starts; INDEX 00 is the pregap before it.
        if (Number(m[1]) === 1) current.seconds = Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / CUE_FPS;
        break;
      }
      case 'REM': {
        const [key = '', ...v] = rest;
        const value = unquote(v.join(' '));
        if (key.toUpperCase() === 'DATE' && /^\d{4}/.test(value)) album.year = Number(value.slice(0, 4));
        if (key.toUpperCase() === 'GENRE') album.genre = value;
        break;
      }
      case 'FILE':
      case 'CATALOG':
      case 'SONGWRITER':
      case 'FLAGS':
      case 'ISRC':
      case 'PREGAP':
      case 'POSTGAP':
      case 'CDTEXTFILE':
        break;
      default:
        skipped.push({ line: i + 1, text: line });
    }
  });
  flush();
  // A track's artist equal to the album artist adds nothing.
  for (const m of markers) if (m.artist && m.artist === album.albumArtist) delete m.artist;
  return { markers, album, skipped, format: 'cue' };
}

function cueTime(sample: number, sampleRate: number): string {
  const frames = Math.round((sample / sampleRate) * CUE_FPS);
  const mm = Math.floor(frames / (60 * CUE_FPS));
  const ss = Math.floor((frames % (60 * CUE_FPS)) / CUE_FPS);
  const ff = frames % CUE_FPS;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

const cueQuote = (s: string) => `"${s.replace(/"/g, "'")}"`;

/** A CUE sheet for the source file. Times are rounded to CUE's 1/75 s frames. */
export function writeCue(markers: readonly Marker[], sampleRate: number, album: AlbumInfo, sourceFileName: string): string {
  const ext = sourceFileName.split('.').pop()?.toLowerCase();
  const type = ext === 'mp3' ? 'MP3' : ext === 'aif' || ext === 'aiff' ? 'AIFF' : 'WAVE';
  const lines: string[] = [];
  if (album.genre) lines.push(`REM GENRE ${cueQuote(album.genre)}`);
  if (album.year) lines.push(`REM DATE ${album.year}`);
  lines.push('REM COMMENT "Songerator"');
  if (album.albumArtist) lines.push(`PERFORMER ${cueQuote(album.albumArtist)}`);
  if (album.title) lines.push(`TITLE ${cueQuote(album.title)}`);
  lines.push(`FILE ${cueQuote(sourceFileName)} ${type}`);
  markers.forEach((m, i) => {
    lines.push(`  TRACK ${String(i + 1).padStart(2, '0')} AUDIO`);
    lines.push(`    TITLE ${cueQuote(m.title || `Track ${i + 1}`)}`);
    if (m.artist || album.albumArtist) lines.push(`    PERFORMER ${cueQuote(m.artist || album.albumArtist)}`);
    lines.push(`    INDEX 01 ${cueTime(m.sample, sampleRate)}`);
  });
  return lines.join('\r\n') + '\r\n';
}

// ---- detection ------------------------------------------------------------------------

/** Guess the format of a text: CUE commands, Audacity's tab-separated seconds, or a tracklist. */
export function detectFormat(text: string): MarkerFormat {
  if (/^\s*(FILE|TRACK)\s/im.test(text) && /^\s*INDEX\s+\d+\s+\d+:\d{2}:\d{2}/im.test(text)) return 'cue';
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('\\'));
  if (lines.length && lines.every((l) => /^\d+(?:[.,]\d+)?\t\d+(?:[.,]\d+)?(\t|$)/.test(l))) return 'audacity';
  return 'tracklist';
}

export function parseMarkers(text: string, format: MarkerFormat = detectFormat(text)): ParseResult {
  const clean = text.replace(/^\uFEFF/, '');
  return format === 'cue' ? parseCue(clean) : format === 'audacity' ? parseAudacityLabels(clean) : parseTracklist(clean);
}

/** Decode a marker file: UTF-8 (with or without BOM) when valid, otherwise Windows-1252 (common for CUE files). */
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export { formatTime };
