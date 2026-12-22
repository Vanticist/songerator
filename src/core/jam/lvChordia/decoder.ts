/**
 * LV-Chordia's chord decoder: a Viterbi pass over the dictionary's chords, scored from the six
 * probability heads, with a fixed penalty for changing chord (so a chord holds until the
 * evidence for a new one is strong). Port of LV-Chordia's JavaScript XHMM (MIT, Music X Lab).
 */
const f = Math.fround;

export interface DictionaryEntry {
  name: string;
  /** Class index per head: triad, bass, seventh, ninth, eleventh, thirteenth. */
  array: number[];
}

/** Frame time step: hop 512 at 22050 Hz. */
export const FRAME_SEC = 512 / 22050;

/** [startSec, endSec, label] for each chord, relative to the start of the audio. */
export function decodeChords(probs: Float32Array[], widths: number[], frames: number, dictionary: DictionaryEntry[]): [number, number, string][] {
  const valid = dictionary.filter(({ array: a }) => a.every((v, i) => v < widths[i]!));
  const nc = valid.length;
  if (frames === 0 || nc === 0) return [];
  const back = new Int32Array(frames * nc);
  let prev = new Float32Array(nc);
  let curr = new Float32Array(nc);
  let best = 0;
  const obs = (t: number, c: number): number => {
    const a = valid[c]!.array;
    let v = f(Math.log(probs[0]![t * widths[0]! + a[0]!]!));
    if (a[1]! >= -1) v = f(v + f(Math.log(probs[1]![t * widths[1]! + a[1]! + 1]!)));
    for (let j = 2; j < 6; j++) if (a[j]! >= 0) v = f(v + f(Math.log(probs[j]![t * widths[j]! + a[j]!]!)));
    return v;
  };
  for (let c = 0; c < nc; c++) prev[c] = c === 0 ? obs(0, c) : -Infinity;
  for (let t = 1; t < frames; t++) {
    const change = f(prev[best]! - 30);
    let nextBest = 0;
    for (let c = 0; c < nc; c++) {
      const same = prev[c]!;
      curr[c] = f(Math.max(same, change) + obs(t, c));
      back[t * nc + c] = same > change ? c : best;
      if (curr[c]! > curr[nextBest]!) nextBest = c;
    }
    [prev, curr] = [curr, prev];
    best = nextBest;
  }
  const labels = new Int32Array(frames);
  labels[frames - 1] = best;
  for (let t = frames - 2; t >= 0; t--) labels[t] = back[(t + 1) * nc + labels[t + 1]!]!;
  const out: [number, number, string][] = [];
  let start = 0;
  for (let t = 0; t < frames; t++) {
    if (t + 1 === frames || labels[t + 1] !== labels[t]) {
      out.push([start * FRAME_SEC, (t + 1) * FRAME_SEC, valid[labels[t]!]!.name]);
      start = t + 1;
    }
  }
  return out;
}
