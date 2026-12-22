import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analyseJam, analysePiece, planPieces, readJam, setDownbeat, writeJam, type JamEngines } from '../src/core/jam/analyze.js';
import { anchoredDownbeats, buildGrid, mergePieces } from '../src/core/jam/grid.js';
import type { JamPiece } from '../src/core/jam/types.js';
import { ffmpegPath, run } from '../src/core/ffmpeg.js';
import { BeatThis, chunkStarts, pickPeaks, snapDownbeats } from '../src/core/jam/beatThis.js';
import { chordAt, chordName, parseChord } from '../src/core/jam/chords.js';
import type { BeatTracker, ChordRecognizer } from '../src/core/jam/engines.js';
import { LvChordia } from '../src/core/jam/lvChordia/index.js';
import { beatNumbers, meter } from '../src/core/jam/meter.js';
import { ToolStore } from '../src/core/tools.js';
import { readWavInfo } from '../src/core/wav.js';
import { makeBand, makeTempDir } from './fixtures.js';

describe('chord names', () => {
  it('reads model labels and shows them for players', () => {
    expect(parseChord('N')).toBeNull();
    expect(chordName('A:min7')).toBe('Am7');
    expect(chordName('G:maj/3')).toBe('G/B');
    expect(chordName('C:maj/b7')).toBe('C/Bb');
    expect(chordName('F#:hdim7')).toBe('F#m7b5');
    expect(chordName('E:sus4(b7)')).toBe('E7sus4');
    expect(chordName('N')).toBe('');
  });

  it('transposes, applies a capo, simplifies and respells', () => {
    expect(chordName('C:maj', { transpose: 2 })).toBe('D');
    expect(chordName('C:maj', { capo: 3 })).toBe('A');
    expect(chordName('Bb:maj7/3', { transpose: 1 })).toBe('Bmaj7/Eb');
    expect(chordName('A:min9', { simple: true })).toBe('Am');
    expect(chordName('D:7', { simple: true })).toBe('D');
    expect(chordName('C#:min', { spelling: 'flats' })).toBe('Dbm');
  });

  it('finds the chord at a time', () => {
    const spans = [
      { start: 0, end: 2, chord: 'C:maj' },
      { start: 2, end: 4, chord: 'G:maj' },
    ];
    expect(chordAt(spans, 2.5)?.chord).toBe('G:maj');
    expect(chordAt(spans, 4)).toBeNull();
  });
});

describe('meter', () => {
  const beats = Array.from({ length: 17 }, (_, i) => i * 0.5 + 0.25);
  it('finds tempo and bar length', () => {
    expect(meter(beats, [0.25, 2.25, 4.25, 6.25])).toEqual({ bpm: 120, beatsPerBar: 4 });
    expect(meter(beats, [0.25, 1.75, 3.25, 4.75])).toEqual({ bpm: 120, beatsPerBar: 3 });
  });
  it('numbers beats in the bar, counting back before the first downbeat', () => {
    expect(beatNumbers(beats.slice(0, 7), [1.25, 3.25], 4)).toEqual([3, 4, 1, 2, 3, 4, 1]);
  });
});

describe('beat post-processing (ported from beat_this)', () => {
  it('windows overlap by the border and the last ends at the end', () => {
    expect(chunkStarts(1000)).toEqual([-6]);
    expect(chunkStarts(3000)).toEqual([-6, 1482, 1506]);
  });
  it('keeps local maxima above 0.5 and merges adjacent ones', () => {
    const l = new Float32Array(20).fill(-5);
    l[3] = 2;
    l[10] = 1;
    l[11] = 1;
    l[15] = -0.1;
    expect(pickPeaks(l)).toEqual([3, 10.5]);
    expect(snapDownbeats([1, 2, 3], [1.1, 2.9, 3.05])).toEqual([1, 3]);
  });
});

describe('pieces', () => {
  it('splits long tracks into equal pieces of at most 10 minutes', () => {
    expect(
      planPieces([
        { start: 0, end: 200 },
        { start: 200, end: 1500 },
      ]),
    ).toEqual([
      { start: 0, end: 200 },
      { start: 200, end: 633.333 },
      { start: 633.333, end: 1066.667 },
      { start: 1066.667, end: 1500 },
    ]);
  });

  it('saves each piece, resumes, and keeps unchanged pieces', async () => {
    const tmp = await makeTempDir();
    try {
      const wavPath = join(tmp.dir, 'band.wav');
      await makeBand(wavPath, { bars: 8 });
      const wav = await readWavInfo(wavPath);
      let calls = 0;
      const beats: BeatTracker = { id: 'fake-beats', track: async () => ({ beats: [0.5, 1], downbeats: [0.5] }), dispose: async () => {} };
      const chords: ChordRecognizer = {
        id: 'fake-chords',
        recognise: async () => {
          calls++;
          return { chords: [[0, 1, 'C:maj']], tuning: 0 };
        },
        dispose: async () => {},
      };
      const engines: JamEngines = { beats, chords };
      const cache = join(tmp.dir, 'jam.json');
      const j = await analyseJam(
        wav,
        'sha',
        cache,
        [
          { start: 0, end: 4 },
          { start: 4, end: 8 },
        ],
        engines,
      );
      expect(j.pieces.map((p) => p.beats)).toEqual([
        [0.5, 1],
        [4.5, 5],
      ]);
      expect(calls).toBe(2);
      await analyseJam(
        wav,
        'sha',
        cache,
        [
          { start: 0, end: 4 },
          { start: 4, end: 6 },
          { start: 6, end: 8 },
        ],
        engines,
      );
      expect(calls).toBe(4);
      expect((await readJam(cache, 'sha'))!.pieces).toHaveLength(3);
      // Analysing one chosen song keeps the others that are still valid.
      const valid = [
        { start: 0, end: 4 },
        { start: 4, end: 6 },
        { start: 6, end: 8 },
      ];
      await analyseJam(wav, 'sha', cache, [{ start: 6, end: 8 }], engines, { valid });
      expect(calls).toBe(4);
      await analyseJam(wav, 'sha', cache, [{ start: 0, end: 8 }], engines, { valid: [{ start: 0, end: 8 }] });
      expect(calls).toBe(5);
      expect((await readJam(cache, 'sha'))!.pieces).toHaveLength(1);
      expect(await readJam(cache, 'other')).toBeNull();
    } finally {
      await tmp.cleanup();
    }
  });
});

// Downloads the beat (191 MB) and chord (14 MB) models once into %TEMP%; set SG_OFFLINE=1 to skip.
describe.skipIf(!!process.env.SG_OFFLINE)('beat and chord models', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  let engines: JamEngines;
  const store = new ToolStore(join(tmpdir(), 'songerator-test-tools'));

  beforeAll(async () => {
    tmp = await makeTempDir();
    for (const id of ['beat-model', 'chord-model'] as const) if (!(await store.path(id))) await store.install(id);
    engines = { beats: await BeatThis.load(store.dir('beat-model'), 'cpu'), chords: await LvChordia.load(store.dir('chord-model'), 'cpu') };
  }, 900_000);
  afterAll(async () => {
    await engines?.beats.dispose();
    await engines?.chords.dispose();
    await tmp?.cleanup();
  });

  it('finds 120 BPM in 4/4 and the chords C G Am F', async () => {
    const path = join(tmp.dir, 'band.wav');
    await makeBand(path, { bars: 16, lead: 1 });
    const wav = await readWavInfo(path);
    const t0 = performance.now();
    const p = await analysePiece(wav, { start: 0, end: wav.totalSamples / wav.sampleRate }, engines);
    console.log(`analysed ${(wav.totalSamples / wav.sampleRate).toFixed(0)} s in ${((performance.now() - t0) / 1000).toFixed(1)} s on the CPU`);
    const m = meter(p.beats, p.downbeats);
    expect(m.bpm).toBeGreaterThan(117);
    expect(m.bpm).toBeLessThan(123);
    expect(m.beatsPerBar).toBe(4);
    // Downbeats land on the bar lines (1 s lead-in, 2 s bars), within 60 ms.
    const off = p.downbeats.map((d) => Math.abs(((d - 1 + 1) % 2) - 1));
    expect(off.filter((x) => x < 0.06).length / off.length).toBeGreaterThan(0.8);
    // Mid-bar, the chord matches the progression in most bars.
    const want = ['C', 'G', 'Am', 'F'];
    let right = 0;
    for (let bar = 0; bar < 16; bar++) if (chordName(chordAt(p.chords, 1 + bar * 2 + 1)?.chord ?? 'N', { simple: true }) === want[bar % 4]) right++;
    expect(right).toBeGreaterThanOrEqual(13);
  }, 300_000);
});

describe('jam grid', () => {
  it('groups beats into bars and names chords where they change', async () => {
    const { buildGrid } = await import('../src/core/jam/grid.js');
    const beats = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5];
    const g = buildGrid(
      {
        beats,
        downbeats: [1, 3],
        chords: [
          { start: 0, end: 2.95, chord: 'C:maj' },
          { start: 2.95, end: 6, chord: 'G:maj' },
        ],
      },
      0,
      10,
    );
    expect(g.meter).toEqual({ bpm: 120, beatsPerBar: 4 });
    expect(g.bars.map((b) => b.map((c) => c.beat))).toEqual([[4], [1, 2, 3, 4], [1, 2, 3, 4]]);
    expect(g.bars.flat().map((c) => (c.change ? c.chord : '-'))).toEqual(['C:maj', '-', '-', '-', '-', 'G:maj', '-', '-', '-']);
  });
});

describe('Jam accuracy (milestone 16, AT-16 core)', () => {
  const piece = (over: Partial<JamPiece> = {}): JamPiece => {
    const beats = Array.from({ length: 16 }, (_, i) => i * 0.5);
    // The model put the "one" on the third beat of each bar (the 1 on the 3).
    return { start: 0, end: 8, beats, downbeats: beats.filter((_, i) => i % 4 === 2), chords: [], tuning: 0, ...over };
  };

  it('"this is 1" counts the bars from the chosen beat, both ways, keeping the bar length', () => {
    const p = piece({ downbeatAnchor: 2 }); // beat 4 (2 s) is really the one
    expect(anchoredDownbeats(p)).toEqual([0, 2, 4, 6]);
    expect(anchoredDownbeats(piece())).toEqual([1, 3, 5, 7]);
    const grid = buildGrid(mergePieces({ version: 1, sha256: 's', engine: 'e', pieces: [p] }), 0, 8);
    expect(grid.bars.map((b) => b[0]!.time)).toEqual([0, 2, 4, 6]);
    expect(grid.bars.every((b) => b[0]!.beat === 1 && b.length === 4)).toBe(true);
  });

  it('remembers "this is 1" in jam.json (nearest beat), and clears it', async () => {
    const tmp = await makeTempDir();
    try {
      const path = join(tmp.dir, 'jam.json');
      await writeJam(path, { version: 1, sha256: 'sha', engine: 'e', pieces: [piece()] });
      const j = await setDownbeat(path, 'sha', 2.1, 2.1);
      expect(j!.pieces[0]!.downbeatAnchor).toBe(2);
      expect((await readJam(path, 'sha'))!.pieces[0]!.downbeatAnchor).toBe(2);
      expect(await setDownbeat(path, 'sha', 20, 20)).toBeNull(); // no piece there
      await setDownbeat(path, 'sha', null, 1);
      expect((await readJam(path, 'sha'))!.pieces[0]!.downbeatAnchor).toBeUndefined();
    } finally {
      await tmp.cleanup();
    }
  });

  it('finds chords from the instruments of a separated song, redoing one found from the mix and keeping its "1"', async () => {
    const tmp = await makeTempDir();
    try {
      const wavPath = join(tmp.dir, 'band.wav');
      await makeBand(wavPath, { bars: 4 });
      const wav = await readWavInfo(wavPath);
      // A stems file where only vocals and drums sound: the instruments are silent.
      const stemsPath = join(tmp.dir, 'stems.wav');
      await run(ffmpegPath, [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=44100:duration=8',
        '-af',
        'pan=12c|c0=c0|c1=c0|c2=c0|c3=c0',
        '-c:a',
        'pcm_s16le',
        stemsPath,
      ]);
      const heard: number[] = [];
      const engines: JamEngines = {
        beats: { id: 'b', track: async () => ({ beats: [0, 0.5, 1, 1.5], downbeats: [0] }), dispose: async () => {} },
        chords: {
          id: 'c',
          recognise: async (pcm) => {
            heard.push(Math.sqrt(pcm.reduce((n, x) => n + x * x, 0) / pcm.length));
            return { chords: [[0, 2, 'C:maj']], tuning: 0 };
          },
          dispose: async () => {},
        },
      };
      const cache = join(tmp.dir, 'jam.json');
      const range = { start: 0, end: 4 };
      await analyseJam(wav, 'sha', cache, [range], engines);
      expect((await readJam(cache, 'sha'))!.pieces[0]!.chordSource).toBe('mix');
      await setDownbeat(cache, 'sha', 1, 1);

      await analyseJam(wav, 'sha', cache, [{ ...range, stems: { path: stemsPath, offset: 0 } }], engines);
      const p = (await readJam(cache, 'sha'))!.pieces;
      expect(p).toHaveLength(1);
      expect(p[0]).toMatchObject({ chordSource: 'instruments', downbeatAnchor: 1 });
      expect(heard[0]).toBeGreaterThan(0.01); // the mix
      expect(heard[1]).toBeLessThan(1e-4); // instruments only: no vocals, no drums
      // Done now: asking again does nothing.
      await analyseJam(wav, 'sha', cache, [{ ...range, stems: { path: stemsPath, offset: 0 } }], engines);
      expect(heard).toHaveLength(2);
    } finally {
      await tmp.cleanup();
    }
  });
});
