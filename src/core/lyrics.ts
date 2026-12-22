/**
 * Working with a transcript (see transcript.ts for making one). Pure functions with no Node
 * imports, so the UI can use them too.
 */

export interface TranscriptSegment {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  text: string;
  /** Bracketed sound descriptions such as "[Music]" or "(applause)" rather than words. */
  nonSpeech?: boolean;
}

export interface Transcript {
  version: 1;
  sha256: string;
  model: string;
  language: string;
  /** Seconds of the recording transcribed so far, from the start. */
  doneSec: number;
  totalSec: number;
  segments: TranscriptSegment[];
}

/** Lines that are words (not "[Music]"), between two times. */
export function wordsBetween(t: Transcript, start: number, end: number): TranscriptSegment[] {
  return t.segments.filter((s) => !s.nonSpeech && s.end > start && s.start < end);
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A title guess: the line sung most often (songs are usually named after the chorus).
 * Returns null when nothing repeats or there are hardly any words.
 */
export function guessTitle(lines: TranscriptSegment[]): string | null {
  const counts = new Map<string, { n: number; text: string }>();
  for (const l of lines) {
    const k = norm(l.text);
    const words = k.split(' ').filter(Boolean);
    if (words.length < 2 || words.length > 12) continue;
    const c = counts.get(k);
    if (c) c.n++;
    else counts.set(k, { n: 1, text: l.text.replace(/[.,!?;:"]+$/g, '').trim() });
  }
  let best: { n: number; text: string } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n || (c.n === best.n && c.text.length < best.text.length)) best = c;
  if (!best || best.n < 2) return null;
  // Short enough for a title: the first six words.
  const words = best.text.split(/\s+/);
  const title = words.slice(0, 6).join(' ');
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/** The most distinctive-looking line to search for: longest of the first few words-only lines. */
export function searchLine(lines: TranscriptSegment[]): string | null {
  const candidates = lines.filter((l) => norm(l.text).split(' ').length >= 4).slice(0, 8);
  if (!candidates.length) return null;
  return candidates.reduce((a, b) => (norm(b.text).length > norm(a.text).length ? b : a)).text;
}
