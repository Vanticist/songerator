/**
 * Lyrics end to end with the real whisper.cpp and base model (downloaded once into %TEMP%
 * by tests/transcript.test.ts): transcribe in the background, see the words in the track
 * list and over the waveform, and read them through the MCP server.
 */
import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectService } from '../src/mcp/service.js';
import { ToolStore } from '../src/core/tools.js';
import { makeSpeech } from '../tests/fixtures.js';
import { launch, openInApp, saveInApp, tempDir, type Launched } from './app.js';

const TOOLS = join(tmpdir(), 'songerator-test-tools');

test('transcribe, show lyrics per track and at the playhead, and serve them to an AI', async () => {
  const store = new ToolStore(TOOLS);
  if (!(await store.path('whisper'))) await store.install('whisper');
  if (!(await store.path('whisper-model-base'))) await store.install('whisper-model-base');
  const tmp = await tempDir('sg lyrics ');
  let l: Launched | null = null;
  try {
    const source = join(tmp.dir, 'announcement.wav');
    await makeSpeech(source, 'Good evening everybody. This next song is called Northern Lights.', 3);
    // A fake lrclib.net that knows one song whose lyrics are the announcement.
    const queries: string[] = [];
    const lrclib = createServer((req, res) => {
      queries.push(new URL(req.url!, 'http://x').searchParams.get('q') ?? '');
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify([
          { trackName: 'Northern Lights (Live)', artistName: 'The Test Band', plainLyrics: 'Good evening everybody\nThis next song is called Northern Lights' },
          { trackName: 'Something Else', artistName: 'Other', plainLyrics: 'nothing like it at all here today' },
        ]),
      );
    });
    await new Promise<void>((r) => lrclib.listen(0, '127.0.0.1', r));
    const lrclibUrl = `http://127.0.0.1:${(lrclib.address() as AddressInfo).port}/api/search`;
    l = await launch(join(tmp.dir, 'projects'), { SG_TOOLS_DIR: TOOLS, SG_LRCLIB_URL: lrclibUrl });
    const { page } = l;
    await openInApp(page, source);

    await page.keyboard.press('Control+Shift+L');
    await expect(page.getByTestId('lyrics-dialog')).toBeVisible();
    await page.getByTestId('lyrics-start').click();
    await expect(page.getByTestId('lyrics-dialog')).toHaveCount(0);
    await expect(page.getByTestId('track-lyrics')).toContainText(/northern lights/i, { timeout: 120_000 });
    await expect(page.getByTestId('transcribe-status')).toHaveCount(0);
    await expect(page.getByText('Look up')).toBeVisible();

    // The line at the playhead shows over the waveform.
    await page.keyboard.press('l'); // +5 s, into the speech
    await expect(page.getByTestId('lyric-line')).toBeVisible();

    // Identify the song online (fake service), review, apply.
    await page.keyboard.press('Control+Shift+L');
    await page.getByTestId('identify-start').click();
    await expect(page.getByTestId('identify-results')).toBeVisible();
    await expect(page.getByTestId('identify-title')).toContainText('Northern Lights — The Test Band');
    await page.getByTestId('identify-apply').click();
    await expect(page.getByTestId('track-title').first()).toHaveValue('Northern Lights');
    // Only phrases from the transcript were sent.
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.every((q) => /^[a-z' ]+$/.test(q))).toBe(true);
    lrclib.close();

    // The MCP side reads the same transcript.
    await saveInApp(page);
    const svc = new ProjectService({
      projectsRoot: () => join(tmp.dir, 'albums'),
      libraryRoot: () => join(tmp.dir, 'library'),
      exportDir: async () => tmp.dir,
    });
    const t = (await svc.getTranscript({ projectId: 'announcement' })) as { complete: boolean; segments: { text: string; track: number }[] };
    expect(t.complete).toBe(true);
    expect(t.segments.map((s) => s.text).join(' ')).toMatch(/northern lights/i);
    expect(t.segments[0]!.track).toBe(1);
  } finally {
    await l?.app.close();
    await tmp.cleanup();
  }
});
