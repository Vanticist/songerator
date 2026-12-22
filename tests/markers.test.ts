import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeEnvelope, findSilences, suggestSplits } from '../src/core/analysis.js';
import {
  decodeText,
  detectFormat,
  parseAudacityLabels,
  parseCue,
  parseMarkers,
  parseTracklist,
  writeAudacityLabels,
  writeCue,
  writeTracklist,
} from '../src/core/markersIO.js';
import { createProject, type Marker } from '../src/core/model.js';
import { Session } from '../src/core/session.js';
import { isZeroCrossing } from '../src/core/snap.js';
import { readWavInfo } from '../src/core/wav.js';
import { makeGapped, makeSweep, makeTempDir, openAlbum } from './fixtures.js';

const SR = 48000;

describe('tracklist parsing', () => {
  it('reads the common styles', () => {
    const r = parseTracklist(
      [
        'Setlist – Live at the Lantern Room',
        '0:00 Intro',
        '4:32 - Song Two',
        '1. [09:05] Song Three',
        '02) 13:47 | Song Four',
        'Song Five 18:00',
        '1:02:03 Encore: The Long One',
        '1:05:00.5 Outro (Reprise)',
        '',
      ].join('\n'),
    );
    expect(r.markers).toEqual([
      { seconds: 0, title: 'Intro' },
      { seconds: 272, title: 'Song Two' },
      { seconds: 545, title: 'Song Three' },
      { seconds: 827, title: 'Song Four' },
      { seconds: 1080, title: 'Song Five' },
      { seconds: 3723, title: 'Encore: The Long One' },
      { seconds: 3900.5, title: 'Outro (Reprise)' },
    ]);
    expect(r.skipped).toEqual([{ line: 1, text: 'Setlist – Live at the Lantern Room' }]);
  });

  it('round-trips through the tracklist writer', () => {
    const markers: Marker[] = [0, 272, 3723].map((s, i) => ({ id: `m${i}`, sample: s * SR, title: `T${i}`, artist: null, excluded: false, origin: 'user' }));
    const text = writeTracklist(markers, SR);
    expect(text).toBe('0:00:00 T0\n0:04:32 T1\n1:02:03 T2\n');
    expect(parseTracklist(text).markers.map((m) => m.seconds)).toEqual([0, 272, 3723]);
  });
});

describe('Audacity labels', () => {
  it('parses point and range labels and skips spectral lines', () => {
    const r = parseAudacityLabels('0.000000\t0.000000\tIntro\n\\\t100.0\t200.0\n272.500000\t280.000000\tSong Two\n');
    expect(r.markers).toEqual([
      { seconds: 0, title: 'Intro' },
      { seconds: 272.5, title: 'Song Two' },
    ]);
    expect(detectFormat('0.000000\t0.000000\tIntro\n272.5\t272.5\tSong Two\n')).toBe('audacity');
  });

  it('writes point labels', () => {
    const m: Marker = { id: 'm1', sample: 272.5 * SR, title: 'Song Two', artist: null, excluded: false, origin: 'user' };
    expect(writeAudacityLabels([m], SR)).toBe('272.500000\t272.500000\tSong Two\n');
  });
});

describe('CUE sheets', () => {
  const cue = [
    'REM GENRE Rock',
    'REM DATE 2026',
    'PERFORMER "Some Band"',
    'TITLE "Live at the Lantern Room"',
    'FILE "show.wav" WAVE',
    '  TRACK 01 AUDIO',
    '    TITLE "Intro"',
    '    PERFORMER "Some Band"',
    '    INDEX 01 00:00:00',
    '  TRACK 02 AUDIO',
    '    TITLE "Song Two"',
    '    PERFORMER "Guest"',
    '    INDEX 00 04:30:00',
    '    INDEX 01 04:32:37',
  ].join('\r\n');

  it('parses tracks, INDEX 01 times in 1/75 s frames, and album fields', () => {
    const r = parseCue(cue);
    expect(detectFormat(cue)).toBe('cue');
    expect(r.album).toEqual({ genre: 'Rock', year: 2026, albumArtist: 'Some Band', title: 'Live at the Lantern Room' });
    expect(r.markers[0]).toEqual({ seconds: 0, title: 'Intro' });
    expect(r.markers[1]!.title).toBe('Song Two');
    expect(r.markers[1]!.artist).toBe('Guest');
    expect(r.markers[1]!.seconds).toBeCloseTo(272 + 37 / 75, 6);
  });

  it('round-trips through the CUE writer', () => {
    const p = createProject(
      { path: 'C:/x/show.wav', sha256: '', sampleRate: SR, channels: 2, bitDepth: 16, totalSamples: 600 * SR },
      { wav: '', peaks: '', analysis: '' },
      { title: 'Live at the Lantern Room', albumArtist: 'Some Band', year: 2026, genre: 'Rock' },
    );
    const markers: Marker[] = [
      { id: 'm1', sample: 0, title: 'Intro', artist: null, excluded: false, origin: 'user' },
      { id: 'm2', sample: Math.round((272 + 37 / 75) * SR), title: 'Song "Two"', artist: 'Guest', excluded: false, origin: 'user' },
    ];
    const text = writeCue(markers, SR, p.album, 'show.wav');
    const back = parseCue(text);
    expect(back.album).toEqual({ genre: 'Rock', year: 2026, albumArtist: 'Some Band', title: 'Live at the Lantern Room' });
    expect(back.markers.map((m) => m.title)).toEqual(['Intro', "Song 'Two'"]);
    expect(back.markers[1]!.seconds).toBeCloseTo(272 + 37 / 75, 6);
    expect(back.markers[1]!.artist).toBe('Guest');
  });

  it('decodes Windows-1252 CUE files', () => {
    const bytes = new Uint8Array([...Buffer.from('TITLE "Caf'), 0xe9, ...Buffer.from('"')]);
    expect(decodeText(bytes)).toBe('TITLE "Café"');
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('ok')]))).toBe('ok');
  });
});

describe('with audio', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  beforeAll(async () => {
    tmp = await makeTempDir();
  });
  afterAll(async () => {
    await tmp?.cleanup();
  });

  it('finds the silences between songs and suggests a split in each gap', async () => {
    const path = join(tmp.dir, 'gapped.wav');
    await makeGapped(path, { seconds: 60, period: 20, gap: 2 });
    const wav = await readWavInfo(path);
    const a = await computeEnvelope(wav, 'x');
    expect(a.rmsDb).toHaveLength(1200);
    // Silences at 18–20 s, 38–40 s and 58–60 s; the last one touches the end.
    const sil = findSilences(a, { thresholdDb: -40, minSilenceSec: 1 });
    expect(sil.map((s) => [s.start / SR, s.end / SR])).toEqual([
      [18, 20],
      [38, 40],
      [58, 60],
    ]);
    const sug = suggestSplits(a, { thresholdDb: -40, minSilenceSec: 1 });
    expect(sug).toHaveLength(2);
    for (const [i, s] of sug.entries()) {
      expect(s.sample / SR).toBeGreaterThanOrEqual(18 + i * 20);
      expect(s.sample / SR).toBeLessThanOrEqual(20 + i * 20);
      expect(s.reason).toBe('silence 2.0s');
    }
    // A gap shorter than the minimum is not a silence; existing markers suppress suggestions.
    expect(suggestSplits(a, { thresholdDb: -40, minSilenceSec: 2.5 })).toHaveLength(0);
    expect(suggestSplits(a, { thresholdDb: -40, minSilenceSec: 1 }, [19 * SR])).toHaveLength(1);
  });

  it('AT-09 (core): a pasted 12-line tracklist becomes 12 titled, snapped markers', async () => {
    const src = join(tmp.dir, 'sweep.wav');
    await makeSweep(src, { seconds: 125 });
    const s = await openAlbum(src, join(tmp.dir, 'p1'));
    const lines = Array.from({ length: 12 }, (_, i) => `${Math.floor((i * 10) / 60)}:${String((i * 10) % 60).padStart(2, '0')} Song ${i + 1}`);
    const r = await s.imports.apply(parseMarkers(lines.join('\n')), { mode: 'replace' });
    expect(r.imported).toBe(12);
    const markers = s.project.markers;
    expect(markers).toHaveLength(12);
    expect(markers.map((m) => m.title)).toEqual(lines.map((_, i) => `Song ${i + 1}`));
    expect(markers[0]!.sample).toBe(0);
    for (let i = 1; i < 12; i++) {
      expect(Math.abs(markers[i]!.sample - i * 10 * SR)).toBeLessThanOrEqual(0.005 * SR);
      expect(await isZeroCrossing(s.wav, markers[i]!.sample)).toBe(true);
      expect(markers[i]!.origin).toBe('import');
    }
    // One undo step.
    s.undo();
    expect(s.project.markers).toHaveLength(1);
    await s.close();
  });

  it('refuses an import with markers closer than 1 s, naming them, and skips times past the end', async () => {
    const src = join(tmp.dir, 'short.wav');
    await makeSweep(src, { seconds: 20 });
    const s = await openAlbum(src, join(tmp.dir, 'p2'));
    await expect(s.imports.apply(parseMarkers('0:05 A\n0:05.5 B'), { mode: 'replace' })).rejects.toThrow(/less than 1 second apart.*"A".*"B"/);
    const r = await s.imports.apply(parseMarkers('0:05 A\n0:50 Too late'), { mode: 'replace' });
    expect(r).toMatchObject({ imported: 1, outside: 1 });
    await s.close();
  });

  it('suggests, accepts, rejects and accepts all, each as one undo step', async () => {
    const src = join(tmp.dir, 'gapped2.wav');
    await makeGapped(src, { seconds: 100, period: 20, gap: 2 });
    const s = await openAlbum(src, join(tmp.dir, 'p3'));
    await s.suggestions.suggest();
    expect(s.project.suggestions).toHaveLength(4);
    const [first, second] = s.project.suggestions;
    const { marker } = await s.suggestions.accept(first!.sample);
    expect(marker.origin).toBe('detector');
    expect((await isZeroCrossing(s.wav, marker.sample)) || marker.sample === first!.sample).toBe(true);
    s.suggestions.reject(second!.sample);
    expect(s.project.suggestions).toHaveLength(2);
    const all = await s.suggestions.acceptAll();
    expect(all.accepted).toBe(2);
    expect(s.project.markers).toHaveLength(4);
    s.undo();
    s.undo();
    s.undo();
    expect(s.project.markers).toHaveLength(1);
    expect(s.project.suggestions).toHaveLength(4);
    // The envelope is cached in the library: reopening the saved album finds it.
    await s.saveAs(join(tmp.dir, 'p3', 'gapped'));
    const again = await Session.openProject(s.state.projectPath!, { library: join(tmp.dir, 'p3', 'library') });
    expect((await again.analysis.get()).rmsDb.length).toBe(2000);
    await again.close();
    await s.close();
  });
});
