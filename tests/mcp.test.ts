import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeEnvelope, findApplause } from '../src/core/analysis.js';
import { Session } from '../src/core/session.js';
import { readWavInfo } from '../src/core/wav.js';
import { connectToApp, LOCK_FILE, startAppLink } from '../src/mcp/link.js';
import { ProjectService } from '../src/mcp/service.js';
import { startWsServer } from '../src/mcp/ws.js';
import { makeShow, makeSweep, makeTempDir, openAlbum } from './fixtures.js';

const SR = 48000;

describe('WebSocket server', () => {
  it('exchanges text messages with a standard client, including large and non-ASCII ones', async () => {
    const server = await startWsServer(
      (req) => req.url === '/?token=ok',
      (c) => c.onMessage((t) => c.send(`echo:${t}`)),
    );
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/?token=ok`);
    await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
    const got: string[] = [];
    const big = 'é雨'.repeat(100_000);
    await new Promise<void>((resolve) => {
      ws.onmessage = (e) => {
        got.push(String(e.data));
        if (got.length === 2) resolve();
      };
      ws.send('hi');
      ws.send(big);
    });
    expect(got).toEqual(['echo:hi', `echo:${big}`]);
    ws.close();

    // A wrong token is refused.
    const bad = new WebSocket(`ws://127.0.0.1:${server.port}/?token=nope`);
    await expect(new Promise((r, j) => ((bad.onopen = r), (bad.onerror = j)))).rejects.toBeTruthy();
    await server.close();
  });
});

describe('MCP service', () => {
  let tmp: Awaited<ReturnType<typeof makeTempDir>>;
  let show: string;
  let projectsRoot: string;
  let library: string;
  beforeAll(async () => {
    tmp = await makeTempDir();
    show = join(tmp.dir, 'mock show.wav');
    await makeShow(show, 120);
    projectsRoot = join(tmp.dir, 'projects');
    library = join(tmp.dir, 'library');
    await mkdir(projectsRoot, { recursive: true });
  });
  afterAll(async () => {
    await tmp?.cleanup();
  });

  it('detects applause but not music or silence', async () => {
    const a = await computeEnvelope(await readWavInfo(show), 'x');
    const ranges = findApplause(a).map((r) => [r.start / SR, r.end / SR]);
    expect(ranges).toHaveLength(4);
    ranges.forEach(([s, e], i) => {
      expect(Math.abs(s! - (24 + 30 * i))).toBeLessThanOrEqual(0.6);
      expect(Math.abs(e! - (29 + 30 * i))).toBeLessThanOrEqual(0.6);
    });
    // A sweep (music-like, pitched) has no applause.
    const sweep = join(tmp.dir, 'sweep.wav');
    await makeSweep(sweep, { seconds: 20 });
    expect(findApplause(await computeEnvelope(await readWavInfo(sweep), 'y'))).toEqual([]);
  });

  it('lists, reads, analyses, proposes and refuses set_markers in Propose mode, on the project file', async () => {
    const s = await openAlbum(show, tmp.dir);
    await s.saveAs(join(projectsRoot, 'mock show'));
    const projectPath = s.state.projectPath!;
    await s.close();
    const svc = new ProjectService({ projectsRoot: () => projectsRoot, libraryRoot: () => library, exportDir: async () => join(tmp.dir, 'exports') });

    const list = (await svc.listProjects()) as { projects: { projectId: string; name: string; durationSec: number }[] };
    expect(list.projects).toEqual([expect.objectContaining({ projectId: projectPath, name: 'mock show', durationSec: 120 })]);

    const an = (await svc.getAnalysis({ projectId: 'mock show' })) as {
      envelope: { dbfs: number[] };
      silences: { start: number; end: number; quietest: number }[];
      applause: unknown[];
      detectorSuggestions: { time: number }[];
    };
    expect(an.envelope.dbfs).toHaveLength(120);
    expect(an.applause).toHaveLength(4);
    // Gaps around 30, 60, 90 (and the lead-in and the end); detector suggestions in their middle.
    expect(an.detectorSuggestions.map((x) => Math.round(x.time))).toEqual([30, 60, 90]);

    const fine = (await svc.getLoudnessWindow({ projectId: projectPath, start: 28, end: 32, resolutionMs: 100 })) as { dbfs: number[] };
    expect(fine.dbfs).toHaveLength(40);
    expect(fine.dbfs[5]).toBeGreaterThan(-30); // 28.5 s: applause
    expect(fine.dbfs[15]).toBeLessThan(-100); // 29.5 s: silence
    expect(fine.dbfs[35]).toBeGreaterThan(-30); // 31.5 s: the next song

    // Proposals become titled suggestions; one near the first marker is skipped with a reason.
    const prop = (await svc.proposeMarkers({
      projectId: projectPath,
      markers: [
        { time: 0.2, title: 'Opener' },
        { time: 30, title: 'Song Two', reason: 'gap after applause' },
        { time: 60, title: 'Song Three' },
        { time: 90.3, title: 'Song Four' },
        { time: 500, title: 'Nope' },
      ],
      client: 'Claude',
    })) as { added: unknown[]; skipped: { why: string }[]; shownInApp: boolean };
    expect(prop.added).toHaveLength(3);
    expect(prop.shownInApp).toBe(false);
    expect(prop.skipped.map((x) => x.why)).toEqual([expect.stringContaining('set_metadata'), expect.stringContaining('outside the recording')]);

    // Propose only: set_markers is refused with directions.
    await expect(svc.setMarkers({ projectId: projectPath, markers: [{ time: 30 }] })).rejects.toThrow(/propose_markers/);

    // The user accepts in the app: titles and origin "ai" carry over.
    let p = await Session.openProject(projectPath, { library });
    expect(p.project.suggestions.map((x) => [x.sample / SR, x.title, x.origin])).toEqual([
      [30, 'Song Two', 'ai'],
      [60, 'Song Three', 'ai'],
      [90.3, 'Song Four', 'ai'],
    ]);
    await p.suggestions.acceptAll();
    expect(p.project.markers.map((m) => [m.title, m.origin])).toEqual([
      ['', 'user'],
      ['Song Two', 'ai'],
      ['Song Three', 'ai'],
      ['Song Four', 'ai'],
    ]);
    p.setSettings({ aiMarkerMode: 'apply' });
    await p.save();
    await p.close();

    // Apply directly: set_markers replaces all markers in one step, snapped, keeping 0.
    const set = (await svc.setMarkers({
      projectId: projectPath,
      markers: [
        { time: 30.01, title: 'B' },
        { time: 60, title: 'C', excluded: true },
      ],
    })) as { applied: number; tracks: number };
    expect(set).toMatchObject({ applied: 2, tracks: 3 });

    // Metadata by track number, album fields, and the export preview.
    await svc.setMetadata({ projectId: projectPath, album: { title: 'Live', albumArtist: 'Band', year: 2026 }, tracks: [{ track: 1, title: 'Opener' }] });
    await expect(svc.setMetadata({ projectId: projectPath, tracks: [{ track: 9, title: 'x' }] })).rejects.toThrow(/No track 9/);
    await expect(svc.setMetadata({ projectId: projectPath, album: { year: 26 } })).rejects.toThrow(/four digits/);
    const pv = (await svc.previewExport({ projectId: projectPath })) as { tracks: { file: string; track: string }[]; albumFolder: string; excluded: unknown[] };
    expect(pv.tracks.map((t) => [t.track, t.file])).toEqual([
      ['1/2', '01 Opener.m4a'],
      ['2/2', '02 B.m4a'],
    ]);
    expect(pv.albumFolder).toBe(join(tmp.dir, 'exports', 'Band', 'Live'));
    expect(pv.excluded).toHaveLength(1);

    p = await Session.openProject(projectPath, { library });
    expect(p.project.markers.map((m) => m.origin)).toEqual(['user', 'ai', 'ai']);
    expect(Math.abs(p.project.markers[1]!.sample - 30.01 * SR)).toBeLessThanOrEqual(0.005 * SR);
    await p.close();
  });

  it('gives chords bar by bar, and per track whether chords and stems exist', async () => {
    const s = await openAlbum(show, tmp.dir);
    await s.saveAs(join(projectsRoot, 'chords'));
    const projectId = s.state.projectPath!;
    // Jam results for the first 8 s: 120 BPM in 4/4, C for a bar then G.
    const beats = Array.from({ length: 16 }, (_, i) => i * 0.5);
    await writeFile(
      s.jam.path,
      JSON.stringify({
        version: 1,
        sha256: s.project.source.sha256,
        engine: 'test',
        pieces: [
          {
            start: 0,
            end: 8,
            beats,
            downbeats: beats.filter((_, i) => i % 4 === 0),
            chords: [
              { start: 0, end: 2, chord: 'C:maj' },
              { start: 2, end: 8, chord: 'G:maj' },
            ],
            tuning: 0,
          },
        ],
      }),
    );
    await s.close();
    const svc = new ProjectService({ projectsRoot: () => projectsRoot, libraryRoot: () => library, exportDir: async () => join(tmp.dir, 'exports') });
    const chords = (await svc.getChords({ projectId, track: 1 })) as { tempoBpm: number; timeSignature: string; bars: { bar: number; chords: string }[] };
    expect(chords.tempoBpm).toBe(120);
    expect(chords.timeSignature).toBe('4/4');
    expect(chords.bars.slice(0, 2)).toEqual([expect.objectContaining({ bar: 1, chords: 'C C C C' }), expect.objectContaining({ bar: 2, chords: 'G G G G' })]);
    const proj = (await svc.getProject({ projectId })) as { tracks: { chords: boolean; stems: boolean; link: unknown }[]; album: { setlist: unknown } };
    expect(proj.album.setlist).toBeNull();
    expect(proj.tracks[0]).toMatchObject({ stems: false, link: null });
    await expect(svc.getChords({ projectId, track: 99 })).rejects.toThrow(/no track 99/);
  });

  it('serves the same operations over the app link, live on the open session', async () => {
    const src = join(tmp.dir, 'live.wav');
    await makeShow(src, 60);
    const session = await openAlbum(src, tmp.dir);
    await session.saveAs(join(projectsRoot, 'live'));
    const notices: string[] = [];
    const userData = join(tmp.dir, 'userdata');
    await mkdir(userData, { recursive: true });
    const svc = new ProjectService({
      projectsRoot: () => projectsRoot,
      libraryRoot: () => library,
      openSession: () => session,
      exportDir: async () => join(tmp.dir, 'exports'),
      onActivity: (m) => notices.push(m),
    });
    const link = await startAppLink(svc, userData);
    expect(JSON.parse(await readFile(join(userData, LOCK_FILE), 'utf8'))).toMatchObject({ port: link.port, pid: process.pid });

    const remote = (await connectToApp(userData))!;
    expect(remote).not.toBeNull();
    const list = (await remote.listProjects()) as { projects: { name: string; openInApp: boolean }[] };
    expect(list.projects.find((x) => x.openInApp)?.name).toBe('live');

    let changes = 0;
    session.on('change', () => changes++);
    const r = (await remote.proposeMarkers({ projectId: 'live', markers: [{ time: 30, title: 'Two' }], client: 'Claude' })) as { shownInApp: boolean };
    expect(r.shownInApp).toBe(true);
    expect(changes).toBe(1);
    expect(session.project.suggestions[0]).toMatchObject({ sample: 30 * SR, title: 'Two', origin: 'ai' });
    expect(notices).toEqual(['Claude proposed 1 split. Review them with Tab, A and R.']);
    // One undo step in the app's history.
    session.undo();
    expect(session.project.suggestions).toEqual([]);

    await expect(remote.getProject({ projectId: 'nothing' })).rejects.toThrow(/No album "nothing"/);
    remote.close();
    await link.close();
    await expect(readFile(join(userData, LOCK_FILE))).rejects.toThrow();
    expect(await connectToApp(userData)).toBeNull();
    await session.close();
  });
});
