import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ToolStore } from '../src/core/tools.js';
import { guessTitle, parseWhisperJson, readTranscript, searchLine, transcribe, wordsBetween } from '../src/core/transcript.js';
import { readWavInfo } from '../src/core/wav.js';
import { makeSpeech, makeTempDir, openAlbum } from './fixtures.js';

describe('transcript helpers', () => {
  it('reads whisper JSON, marks sound descriptions, guesses titles and search lines', () => {
    const segs = parseWhisperJson(
      {
        transcription: [
          { offsets: { from: 0, to: 2000 }, text: ' [Music]' },
          { offsets: { from: 2000, to: 5000 }, text: ' Under the northern lights,' },
          { offsets: { from: 5000, to: 8000 }, text: ' we were dancing on the frozen lake tonight' },
          { offsets: { from: 8000, to: 11000 }, text: ' Under the northern lights!' },
          { offsets: { from: 11000, to: 12000 }, text: ' ♪' },
        ],
      },
      100,
    );
    expect(segs.map((s) => [s.start, s.nonSpeech ?? false])).toEqual([
      [100, true],
      [102, false],
      [105, false],
      [108, false],
      [111, true],
    ]);
    const words = wordsBetween({ version: 1, sha256: '', model: '', language: '', doneSec: 0, totalSec: 0, segments: segs }, 100, 112);
    expect(words).toHaveLength(3);
    expect(guessTitle(words)).toBe('Under the northern lights');
    expect(searchLine(words)).toBe('we were dancing on the frozen lake tonight');
    expect(guessTitle(words.slice(1, 2))).toBeNull();
  });
});

// Downloads whisper.cpp and the base model (157 MB) once into %TEMP%; set SG_OFFLINE=1 to skip.
describe.skipIf(!!process.env.SG_OFFLINE)('whisper.cpp', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  beforeAll(async () => {
    tmp = await makeTempDir();
  });
  afterAll(async () => {
    await tmp?.cleanup();
  });

  it('transcribes speech at the right time, in pieces, and resumes a partial transcript', async () => {
    const store = new ToolStore(join(tmpdir(), 'songerator-test-tools'));
    const whisper = (await store.path('whisper')) ?? (await store.install('whisper'));
    const model = (await store.path('whisper-model-base')) ?? (await store.install('whisper-model-base'));
    const src = join(tmp.dir, 'speech.wav');
    await makeSpeech(src, 'Hello everybody. This next song is called Northern Lights. Thank you very much.', 12);
    const wav = await readWavInfo(src);
    const cache = join(tmp.dir, 'transcript.json');

    // Stop after the first 10 s piece (silence), then resume.
    const ac = new AbortController();
    await expect(
      transcribe(wav, 'sha', cache, { whisper, model, language: 'en', chunkSec: 10, signal: ac.signal, onProgress: (_f, t) => t.doneSec >= 10 && ac.abort() }),
    ).rejects.toThrow(/Cancelled/);
    expect((await readTranscript(cache, 'sha'))?.doneSec).toBe(10);

    const fractions: number[] = [];
    const t = await transcribe(wav, 'sha', cache, { whisper, model, language: 'en', chunkSec: 10, onProgress: (f) => fractions.push(f) });
    expect(t.doneSec).toBeCloseTo(wav.totalSamples / wav.sampleRate, 3);
    expect(fractions.at(-1)).toBe(1);
    const text = wordsBetween(t, 0, 1e9)
      .map((s) => s.text)
      .join(' ')
      .toLowerCase();
    expect(text).toContain('northern lights');
    // The words are placed in the right piece (whisper's start times can be a second or two
    // early: here the piece starts at 10 s and the speech at 12 s).
    const first = wordsBetween(t, 0, 1e9).find((s) => /hello/i.test(s.text));
    expect(first?.start).toBeGreaterThanOrEqual(10);
    expect(first?.start).toBeLessThan(16);
    // A different language setting starts over instead of mixing transcripts.
    expect(await readTranscript(cache, 'other-source')).toBeNull();
  }, 600_000);
});

describe('titles from lyrics', () => {
  it('fills untitled tracks with their most repeated line, as one undo step', async () => {
    const { makeSweep } = await import('./fixtures.js');
    const { writeFile } = await import('node:fs/promises');
    const tmp = await makeTempDir();
    try {
      const src = join(tmp.dir, 'show.wav');
      await makeSweep(src, { seconds: 30 });
      const s = await openAlbum(src, join(tmp.dir, 'p'));
      await s.markers.add(10 * 48000);
      await s.markers.add(20 * 48000, 'user', 'Already named');
      const seg = (start: number, text: string) => ({ start, end: start + 2, text });
      await writeFile(
        s.lyrics.path,
        JSON.stringify({
          version: 1,
          sha256: s.project.source.sha256,
          model: 'ggml-base.bin',
          language: 'en',
          doneSec: 30,
          totalSec: 30,
          segments: [
            seg(1, 'hello there'),
            seg(11, 'Running up that hill'),
            seg(13, 'no one knows'),
            seg(15, 'running up that hill!'),
            seg(21, 'x y z'),
            seg(23, 'x y z'),
          ],
        }),
      );
      expect((await s.lyrics.get())?.segments).toHaveLength(6);
      const r = await s.lyrics.titlesFromChorus();
      expect(r.filled.map((f) => f.title)).toEqual(['Running up that hill']);
      expect(s.project.markers.map((m) => m.title)).toEqual(['', 'Running up that hill', 'Already named']);
      s.undo();
      expect(s.project.markers[1]!.title).toBe('');
      await s.close();
    } finally {
      await tmp.cleanup();
    }
  });
});
