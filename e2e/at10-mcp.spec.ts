/**
 * AT-10 (automated part): an MCP client starts `Songerator --mcp` exactly as Claude
 * Desktop would, reads the analysis of a recording with known gaps, proposes markers the
 * way an AI would, and the suggestions appear in the running app within 2 s, within 1 s of
 * the true boundaries. The listening/Claude Desktop part is left to the user.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { makeShow } from '../tests/fixtures.js';
import { appCommand, launch, openInApp, saveInApp, tempDir, type Launched } from './app.js';

const SR = 48000;

async function mcpClient(projectsDir: string): Promise<Client> {
  const base = dirname(projectsDir);
  const transport = new StdioClientTransport({
    ...appCommand(['--mcp']),
    env: {
      ...(process.env as Record<string, string>),
      SG_PROJECTS_DIR: projectsDir,
      SG_USER_DATA: join(base, 'userdata'),
      SG_EXPORT_DIR: join(base, 'exports'),
      SG_LIBRARY_DIR: join(base, 'library'),
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'claude-ai', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

async function call<T>(client: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  if (r.isError) throw new Error(r.content[0]!.text);
  return JSON.parse(r.content[0]!.text) as T;
}

test('AT-10: proposals from an MCP client appear in the app within 2 s, within 1 s of the true boundaries', async () => {
  const tmp = await tempDir('sg e2e mcp ');
  let l: Launched | null = null;
  let client: Client | null = null;
  try {
    const source = join(tmp.dir, 'mock show.wav');
    await makeShow(source, 150); // songs start at 0 (after 1 s lead-in), 30, 60, 90, 120 s
    const projectsDir = join(tmp.dir, 'projects');
    l = await launch(projectsDir);
    const { page } = l;
    await openInApp(page, source);

    client = await mcpClient(projectsDir);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools.sort()).toEqual(
      [
        'get_analysis',
        'get_chords',
        'get_loudness_window',
        'get_project',
        'get_transcript',
        'list_projects',
        'preview_export',
        'propose_markers',
        'set_markers',
        'set_metadata',
      ].sort(),
    );

    // The "AI": find the open project, read the gaps, match a setlist to them.
    const { projects } = await call<{ projects: { projectId: string; openInApp: boolean }[] }>(client, 'list_projects');
    const projectId = projects.find((p) => p.openInApp)!.projectId;
    const project = await call<{ aiMarkerMode: string; tracks: unknown[] }>(client, 'get_project', { projectId });
    expect(project).toMatchObject({ aiMarkerMode: 'propose', tracks: [expect.anything()] });
    const analysis = await call<{ silences: { start: number; end: number; quietest: number }[]; applause: { start: number; end: number }[] }>(
      client,
      'get_analysis',
      { projectId },
    );
    expect(analysis.applause).toHaveLength(5);
    const setlist = ['Opener', 'Second Song', 'Third Song', 'Fourth Song', 'Encore'];
    const gaps = analysis.silences.filter((s) => s.start > 0 && s.end < 150 && analysis.applause.some((a) => Math.abs(a.end - s.start) < 1.5));
    expect(gaps).toHaveLength(4);
    const proposals = gaps.map((g, i) => ({ time: g.quietest, title: setlist[i + 1], reason: `silence after applause at ${g.start}s` }));

    const t0 = Date.now();
    await call(client, 'propose_markers', { projectId, markers: proposals });
    await expect(page.getByTestId('suggestion-bar')).toContainText('4 suggested splits from the AI', { timeout: 2000 });
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(2000);
    await expect(page.getByTestId('toast')).toContainText('Claude proposed 4 splits');

    // Name the first track, then the user accepts everything.
    await call(client, 'set_metadata', { projectId, tracks: [{ track: 1, title: setlist[0] }], album: { title: 'Mock Show', albumArtist: 'Test Band' } });
    await page.keyboard.press('Shift+A');
    await expect(page.getByTestId('track-row')).toHaveCount(5);
    const starts = await page.getByTestId('track-row').evaluateAll((rows) => rows.map((r) => Number((r as HTMLElement).dataset.start)));
    [0, 30, 60, 90, 120].forEach((truth, i) => expect(Math.abs(starts[i]! / SR - truth)).toBeLessThanOrEqual(1));
    expect(await page.getByTestId('track-title').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(setlist);

    // Propose only: set_markers is refused; after the user switches to Apply directly it works and is undoable.
    await expect(call(client, 'set_markers', { projectId, markers: [{ time: 45 }] })).rejects.toThrow(/Propose only/);
    await page.getByTestId('ai-mode').selectOption('apply');
    await call(client, 'set_markers', {
      projectId,
      markers: [
        { time: 0, title: 'All of it' },
        { time: 75, title: 'Second half' },
      ],
    });
    await expect(page.getByTestId('track-row')).toHaveCount(2);
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('track-row')).toHaveCount(5);

    const preview = await call<{ tracks: { file: string }[] }>(client, 'preview_export', { projectId });
    expect(preview.tracks.map((t) => t.file)).toEqual(setlist.map((s, i) => `0${i + 1} ${s}.m4a`));
    console.log(`AT-10: suggestions visible ${elapsed} ms after propose_markers`);
  } finally {
    await client?.close();
    await l?.app.close();
    await tmp.cleanup();
  }
});

test('MCP without the app running edits the album file', async () => {
  const tmp = await tempDir('sg e2e mcp off ');
  let client: Client | null = null;
  try {
    const source = join(tmp.dir, 'mock show.wav');
    await makeShow(source, 90);
    const projectsDir = join(tmp.dir, 'projects');
    // Make and save the album with the app, then close it.
    const l = await launch(projectsDir);
    await openInApp(l.page, source);
    await saveInApp(l.page);
    await l.app.close();

    client = await mcpClient(projectsDir);
    const { projects } = await call<{ projects: { projectId: string; openInApp: boolean }[] }>(client, 'list_projects');
    expect(projects).toHaveLength(1);
    expect(projects[0]!.openInApp).toBe(false);
    const r = await call<{ shownInApp: boolean; message: string }>(client, 'propose_markers', {
      projectId: projects[0]!.projectId,
      markers: [
        { time: 30, title: 'Two' },
        { time: 60, title: 'Three' },
      ],
    });
    expect(r.shownInApp).toBe(false);
    const saved = JSON.parse(await readFile(projects[0]!.projectId, 'utf8')) as { suggestions: { sample: number; title: string }[] };
    expect(saved.suggestions.map((s) => [s.sample / SR, s.title])).toEqual([
      [30, 'Two'],
      [60, 'Three'],
    ]);
  } finally {
    await client?.close();
    await tmp.cleanup();
  }
});
