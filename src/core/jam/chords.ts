/**
 * Chord labels for people: "A:min7" → "Am7", "G:maj/3" → "G/B", with transposing, a capo, and
 * a simple mode that shows only major and minor. No Node imports (the UI uses it).
 */

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/** The model's own spelling, used for the key a chord is written in. */
const NATIVE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DEGREE: Record<string, number> = { '1': 0, '2': 2, '3': 4, '4': 5, '5': 7, '6': 9, '7': 11, '9': 2, '11': 5, '13': 9 };

const QUALITY: Record<string, string> = {
  maj: '',
  min: 'm',
  '7': '7',
  maj7: 'maj7',
  min7: 'm7',
  dim: 'dim',
  aug: 'aug',
  dim7: 'dim7',
  hdim7: 'm7b5',
  sus2: 'sus2',
  sus4: 'sus4',
  'sus4(b7)': '7sus4',
  '9': '9',
  maj9: 'maj9',
  min9: 'm9',
  '11': '11',
  '13': '13',
};
const MINORISH = new Set(['min', 'min7', 'min9', 'dim', 'dim7', 'hdim7']);

export interface Chord {
  /** Pitch class of the root, 0 = C. */
  root: number;
  quality: string;
  /** Pitch class of the bass note when it is not the root. */
  bass: number | null;
}

/** Parse a model label; null for "N" (no chord) or anything unreadable. */
export function parseChord(label: string): Chord | null {
  const m = /^([A-G])([#b]*):([^/]+)(?:\/([#b]*)(\d+))?$/.exec(label);
  if (!m) return null;
  const acc = (s: string) => [...s].reduce((n, c) => n + (c === '#' ? 1 : -1), 0);
  const root = (((NOTE[m[1]!]! + acc(m[2]!)) % 12) + 12) % 12;
  const bass = m[5] !== undefined && DEGREE[m[5]] !== undefined ? (((root + DEGREE[m[5]]! + acc(m[4] ?? '')) % 12) + 12) % 12 : null;
  return { root, quality: m[3]!, bass: bass === root ? null : bass };
}

export interface ChordStyle {
  /** Semitones up (+) or down (−), e.g. to sing in another key. */
  transpose?: number;
  /** Capo fret: chords are shown as the shapes to play with the capo on. */
  capo?: number;
  /** Major and minor only. */
  simple?: boolean;
  /** Spell with flats instead of sharps; by default the model's spelling (C#, Eb, F#, Ab, Bb). */
  spelling?: 'native' | 'sharps' | 'flats';
}

/** "Am7", "G/B", "C#", or "" for no chord. */
export function chordName(label: string, style: ChordStyle = {}): string {
  const c = parseChord(label);
  if (!c) return '';
  const shift = (style.transpose ?? 0) - (style.capo ?? 0);
  const names = style.spelling === 'flats' ? FLAT : style.spelling === 'sharps' ? SHARP : NATIVE;
  const pc = (n: number) => names[(((n + shift) % 12) + 12) % 12]!;
  if (style.simple) return pc(c.root) + (MINORISH.has(c.quality) ? 'm' : '');
  const q = QUALITY[c.quality] ?? c.quality;
  return pc(c.root) + q + (c.bass !== null ? `/${pc(c.bass)}` : '');
}

/** The chord sounding at `t` (seconds), or null. `spans` must be sorted. */
export function chordAt<T extends { start: number; end: number }>(spans: readonly T[], t: number): T | null {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid]!;
    if (t < s.start) hi = mid - 1;
    else if (t >= s.end) lo = mid + 1;
    else return s;
  }
  return null;
}
