/**
 * Session features depend only on EditContext, so they can be tested with a stub: no audio,
 * no files, no undo history. Each commit is recorded instead.
 */
import { describe, expect, it } from 'vitest';
import { createProject, type Project } from '../src/core/model.js';
import { AlbumEdits } from '../src/core/session/album.js';
import type { EditContext } from '../src/core/session/context.js';
import { MarkerEdits } from '../src/core/session/markers.js';
import type { SessionState } from '../src/core/session/state.js';
import type { WavInfo } from '../src/core/wav.js';

const SR = 44100;

function stub(): EditContext & { commits: string[] } {
  let project: Project = createProject(
    { path: 'x.wav', sha256: '', sampleRate: SR, channels: 2, bitDepth: 16, totalSamples: SR * 600 },
    { wav: 'cache/x.wav', peaks: 'cache/peaks.bin', analysis: 'cache/analysis.json' },
  );
  project = { ...project, settings: { ...project.settings, snapToZeroCrossing: false } };
  let revision = 0;
  const state = (): SessionState => ({
    projectPath: 'x.sgtr',
    suggestedPath: 'x.sgtr',
    isAlbum: true,
    dirty: false,
    fingerprint: 'f',
    project,
    canUndo: revision > 0,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,
    savedAt: null,
    saveError: null,
    revision,
  });
  const commits: string[] = [];
  return {
    commits,
    get project() {
      return project;
    },
    wav: { totalSamples: SR * 600, sampleRate: SR, channels: 2 } as WavInfo,
    dataDir: '.',
    get state() {
      return state();
    },
    commit(next, label) {
      if (next === project) return state();
      project = next;
      revision++;
      commits.push(label);
      return state();
    },
  };
}

describe('session features against a stub EditContext', () => {
  it('MarkerEdits adds, renames, nudges and removes, one commit each', async () => {
    const ctx = stub();
    const markers = new MarkerEdits(ctx);
    const { marker } = await markers.add(SR * 60, 'user', 'Song 2');
    expect(ctx.project.markers.map((m) => m.sample)).toEqual([0, SR * 60]);
    markers.update(marker.id, { title: 'Renamed' });
    markers.update(marker.id, { title: 'Renamed' }); // unchanged: no commit
    markers.nudge(marker.id, 441);
    expect(ctx.project.markers[1]).toMatchObject({ title: 'Renamed', sample: SR * 60 + 441 });
    markers.remove(marker.id);
    expect(ctx.project.markers).toHaveLength(1);
    expect(ctx.commits).toEqual(['Add marker', 'Edit track', 'Nudge marker', 'Delete marker']);
  });

  it('clamps markers to the recording', async () => {
    const ctx = stub();
    const { marker } = await new MarkerEdits(ctx).add(SR * 9999);
    expect(marker.sample).toBe(SR * 600 - 1);
  });

  it('AlbumEdits.updateMetadata is one step for album and tracks, and skips no-ops', () => {
    const ctx = stub();
    const album = new AlbumEdits(ctx);
    const id = ctx.project.markers[0]!.id;
    album.updateMetadata({ title: 'Live', albumArtist: 'Band' }, [{ id, title: 'Intro' }], 'Import');
    album.updateMetadata({ title: 'Live' }, [{ id, title: 'Intro' }], 'Again');
    expect(ctx.project.album).toMatchObject({ title: 'Live', albumArtist: 'Band' });
    expect(ctx.project.markers[0]!.title).toBe('Intro');
    expect(ctx.commits).toEqual(['Import']);
  });
});

describe('CatalogueEdits against a stub EditContext', () => {
  it('links a recording, applies a setlist in one step, and fills empty album details', async () => {
    const { CatalogueEdits } = await import('../src/core/session/catalogue.js');
    const ctx = stub();
    const cat = new CatalogueEdits(ctx);
    const id = ctx.project.markers[0]!.id;
    cat.linkRecording(id, { source: 'musicbrainz', id: 'r1', title: 'Glass Harbour', artist: 'Velvet Engines', live: true }, { useNames: true });
    expect(ctx.project.markers[0]).toMatchObject({ title: 'Glass Harbour', artist: 'Velvet Engines', link: { id: 'r1' } });
    cat.applySetlist(
      { source: 'setlist.fm', id: 's1', url: 'u', artist: 'Velvet Engines', date: '2011-07-09', venue: 'Riverside Park', city: 'London', country: 'UK' },
      [{ id, title: 'Intro Jam' }],
    );
    expect(ctx.project.album).toMatchObject({
      albumArtist: 'Velvet Engines',
      year: 2011,
      title: 'Live at Riverside Park, London (2011-07-09)',
      setlist: { id: 's1' },
    });
    expect(ctx.project.markers[0]!.title).toBe('Intro Jam');
    expect(ctx.commits).toEqual(['Identify "Glass Harbour"', 'Setlist from setlist.fm (1 titles)']);
  });
});
