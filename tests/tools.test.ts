import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadLink, infoFromJson, probeLink, tracklistFromDescription } from '../src/core/linkImport.js';
import { download, DownloadError, ToolStore } from '../src/core/tools.js';
import { makeMp3, makeSweep, makeTempDir } from './fixtures.js';

/** Serve files from a map of path → file on 127.0.0.1. */
async function serve(files: Record<string, string>): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    const f = files[req.url ?? ''];
    if (!f) return void res.writeHead(404).end();
    void stat(f).then((s) => {
      res.writeHead(200, { 'content-length': s.size, 'content-type': f.endsWith('.mp3') ? 'audio/mpeg' : 'application/octet-stream' });
      createReadStream(f).pipe(res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

describe('downloads', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  let srv: Awaited<ReturnType<typeof serve>>;
  let mp3: string;
  beforeAll(async () => {
    tmp = await makeTempDir();
    mp3 = join(tmp.dir, 'live set.mp3');
    const wav = join(tmp.dir, 'live set.wav');
    await makeSweep(wav, { seconds: 8 });
    await makeMp3(wav, mp3);
    srv = await serve({ '/live-set.mp3': mp3 });
  });
  afterAll(async () => {
    srv?.server.close();
    await tmp?.cleanup();
  });

  it('downloads with progress, verifies the checksum and leaves nothing behind on a mismatch', async () => {
    const sha = createHash('sha256')
      .update(await readFile(mp3))
      .digest('hex');
    const seen: number[] = [];
    const dest = join(tmp.dir, 'got.mp3');
    await download(`${srv.url}/live-set.mp3`, dest, sha, { onProgress: (r) => seen.push(r) });
    expect((await stat(dest)).size).toBe((await stat(mp3)).size);
    expect(seen.at(-1)).toBe((await stat(mp3)).size);

    const bad = join(tmp.dir, 'bad.mp3');
    await expect(download(`${srv.url}/live-set.mp3`, bad, '0'.repeat(64))).rejects.toThrow(DownloadError);
    await expect(access(bad)).rejects.toThrow();
    await expect(access(`${bad}.part`)).rejects.toThrow();
    await expect(download(`${srv.url}/missing`, bad, sha)).rejects.toThrow(/404/);
  });

  it('reads chapters, or a tracklist in the description, from link details', () => {
    const withChapters = infoFromJson({
      id: 'abc',
      title: 'Band – Live at the Lantern Room 2019 (Full Concert)',
      channel: 'Band',
      upload_date: '20190412',
      duration: 600,
      chapters: [
        { start_time: 0, end_time: 200, title: 'Intro ' },
        { start_time: 200, end_time: 600, title: 'Song Two' },
      ],
      extractor_key: 'Youtube',
    });
    expect(withChapters).toMatchObject({
      year: 2019,
      markersFrom: 'chapters',
      channel: 'Band',
      markers: [
        { seconds: 0, title: 'Intro' },
        { seconds: 200, title: 'Song Two' },
      ],
    });

    const desc = 'Thanks for watching!\nSetlist:\n0:00 Intro\n3:20 Song Two\n7:45 Song Three\n\nFollow us at 12:00 on Friday';
    expect(tracklistFromDescription(desc, 600).map((m) => m.title)).toEqual(['Intro', 'Song Two', 'Song Three']);
    expect(infoFromJson({ id: 'x', description: desc, duration: 600 }).markersFrom).toBe('description');
    // Too few timestamps, or not in order: not a tracklist.
    expect(tracklistFromDescription('Live from 9:30 club\nDoors 8:00', 600)).toEqual([]);
    expect(tracklistFromDescription('5:00 a\n1:00 b\n9:00 c', 600)).toEqual([]);
  });

  // Downloads yt-dlp from GitHub once (cached in %TEMP%); set SG_OFFLINE=1 to skip.
  it.skipIf(!!process.env.SG_OFFLINE)(
    'installs yt-dlp (checksum verified) and downloads audio from a link with it',
    async () => {
      const store = new ToolStore(join(tmpdir(), 'songerator-test-tools'));
      const ytdlp = (await store.path('yt-dlp')) ?? (await store.install('yt-dlp'));
      expect(basename(ytdlp)).toBe('yt-dlp.exe');

      const info = await probeLink(ytdlp, `${srv.url}/live-set.mp3`);
      expect(info.site).toBe('Generic');
      expect(info.markers).toEqual([]);

      const fractions: number[] = [];
      const out = join(tmp.dir, 'downloads é');
      const got = await downloadLink(ytdlp, `${srv.url}/live-set.mp3`, out, { onProgress: (f) => fractions.push(f) });
      expect(got.audio.startsWith(out)).toBe(true);
      expect(await readFile(got.audio)).toEqual(await readFile(mp3)); // as served, not re-encoded
      expect(fractions.at(-1)).toBe(1);

      await expect(probeLink(ytdlp, 'not a link')).rejects.toThrow(/web link/);
      await expect(probeLink(ytdlp, `${srv.url}/missing`)).rejects.toThrow(/404/);
    },
    180_000,
  );
});
