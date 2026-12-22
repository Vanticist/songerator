/**
 * Project model (spec §6). Pure: no Node imports, so the renderer can use it too. Times are integer sample indices; seconds are for display only.
 * Segments are derived from markers and never stored, so gaps and overlaps cannot exist.
 *
 * All edit functions are pure: they return a new Project and never mutate the old one,
 * which keeps undo/redo (milestone 2) a matter of keeping old states.
 */
import type { BitDepth } from './ffmpeg.js';
import type { RecordingLink, SetlistRef } from './catalogue/types.js';

export type MarkerOrigin = 'user' | 'ai' | 'detector' | 'import';

export interface Marker {
  id: string;
  sample: number;
  title: string;
  artist: string | null;
  comment?: string | null;
  excluded: boolean;
  origin: MarkerOrigin;
  /** The catalogued recording this track is (MusicBrainz), once the user linked it. */
  link?: RecordingLink | null;
}

export interface Suggestion {
  sample: number;
  reason: string;
  confidence: number;
  origin: MarkerOrigin;
  /** Track title proposed with it (AI proposals); becomes the marker's title when accepted. */
  title?: string;
}

export interface SourceInfo {
  path: string;
  sha256: string;
  sampleRate: number;
  channels: number;
  bitDepth: BitDepth;
  totalSamples: number;
}

export interface AlbumInfo {
  title: string;
  albumArtist: string;
  year: number | null;
  genre: string;
  coverArt: string | null;
  /** The concert on setlist.fm, once the user matched the recording to it. */
  setlist?: SetlistRef | null;
}

export interface ProjectSettings {
  snapToZeroCrossing: boolean;
  snapWindowMs: number;
  edgeFadeMs: number;
  aiMarkerMode: 'propose' | 'apply';
  /** Suggest splits: windows quieter than this (dBFS) count as silence. */
  suggestThresholdDb: number;
  /** Suggest splits: minimum silence length in seconds. */
  suggestMinSilenceSec: number;
}

export interface Project {
  version: 1;
  source: SourceInfo;
  cache: { wav: string; peaks: string; analysis: string };
  album: AlbumInfo;
  markers: Marker[];
  suggestions: Suggestion[];
  settings: ProjectSettings;
}

export interface Segment {
  index: number;
  markerId: string;
  start: number;
  /** Exclusive. */
  end: number;
  title: string;
  artist: string | null;
  comment: string | null;
  excluded: boolean;
}

export class ProjectInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectInvariantError';
  }
}

export const DEFAULT_SETTINGS: ProjectSettings = {
  snapToZeroCrossing: true,
  snapWindowMs: 5,
  edgeFadeMs: 10,
  aiMarkerMode: 'propose',
  suggestThresholdDb: -40,
  suggestMinSilenceSec: 1.0,
};

export function createProject(source: SourceInfo, cache: Project['cache'], album: Partial<AlbumInfo> = {}): Project {
  return {
    version: 1,
    source,
    cache,
    album: { title: '', albumArtist: '', year: null, genre: '', coverArt: null, ...album },
    markers: [{ id: 'm1', sample: 0, title: '', artist: null, excluded: false, origin: 'user' }],
    suggestions: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

/**
 * Check the §6 invariants:
 *  1. the first marker is at sample 0;
 *  2. markers are sorted, unique, and at least 1 second apart;
 *  plus: every marker lies inside the file, ids are unique, samples are integers.
 */
export function validateMarkers(markers: readonly Marker[], source: Pick<SourceInfo, 'sampleRate' | 'totalSamples'>): void {
  if (markers.length === 0) throw new ProjectInvariantError('A project needs at least one marker');
  if (markers[0]!.sample !== 0) throw new ProjectInvariantError('The first marker must be at sample 0');
  const ids = new Set<string>();
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i]!;
    if (!Number.isSafeInteger(m.sample)) throw new ProjectInvariantError(`Marker ${m.id}: sample must be an integer`);
    if (m.sample < 0 || m.sample >= source.totalSamples) {
      throw new ProjectInvariantError(`Marker ${m.id}: sample ${m.sample} is outside the file`);
    }
    if (ids.has(m.id)) throw new ProjectInvariantError(`Duplicate marker id ${m.id}`);
    ids.add(m.id);
    if (i > 0) {
      const gap = m.sample - markers[i - 1]!.sample;
      if (gap <= 0) throw new ProjectInvariantError('Markers must be sorted and unique');
      if (gap < source.sampleRate) {
        throw new ProjectInvariantError(`Markers ${markers[i - 1]!.id} and ${m.id} are closer than 1 second`);
      }
    }
  }
}

function withMarkers(project: Project, markers: Marker[]): Project {
  const sorted = [...markers].sort((a, b) => a.sample - b.sample);
  validateMarkers(sorted, project.source);
  return { ...project, markers: sorted };
}

function nextMarkerId(markers: readonly Marker[]): string {
  let max = 0;
  for (const m of markers) {
    const n = /^m(\d+)$/.exec(m.id);
    if (n) max = Math.max(max, Number(n[1]));
  }
  return `m${max + 1}`;
}

export interface NewMarker {
  sample: number;
  title?: string;
  artist?: string | null;
  excluded?: boolean;
  origin?: MarkerOrigin;
}

/** Add a marker. The sample should already be snapped if snapping is on (see snap.ts). */
export function addMarker(project: Project, m: NewMarker): Project {
  const marker: Marker = {
    id: nextMarkerId(project.markers),
    sample: m.sample,
    title: m.title ?? '',
    artist: m.artist ?? null,
    excluded: m.excluded ?? false,
    origin: m.origin ?? 'user',
  };
  return withMarkers(project, [...project.markers, marker]);
}

export function moveMarker(project: Project, id: string, sample: number): Project {
  const target = project.markers.find((m) => m.id === id);
  if (!target) throw new ProjectInvariantError(`No marker ${id}`);
  if (target.sample === 0 && sample !== 0) throw new ProjectInvariantError('The first marker cannot be moved');
  return withMarkers(
    project,
    project.markers.map((m) => (m.id === id ? { ...m, sample } : m)),
  );
}

export function removeMarker(project: Project, id: string): Project {
  const target = project.markers.find((m) => m.id === id);
  if (!target) throw new ProjectInvariantError(`No marker ${id}`);
  if (target.sample === 0) throw new ProjectInvariantError('The first marker cannot be removed');
  return withMarkers(
    project,
    project.markers.filter((m) => m.id !== id),
  );
}

export function updateMarker(project: Project, id: string, fields: Partial<Pick<Marker, 'title' | 'artist' | 'comment' | 'excluded' | 'link'>>): Project {
  if (!project.markers.some((m) => m.id === id)) throw new ProjectInvariantError(`No marker ${id}`);
  return withMarkers(
    project,
    project.markers.map((m) => (m.id === id ? { ...m, ...fields } : m)),
  );
}

/**
 * Replace all markers at once (import). Ids are assigned fresh; the list is sorted and
 * must satisfy the invariants, including a marker at sample 0.
 */
export function replaceMarkers(project: Project, markers: Omit<Marker, 'id'>[]): Project {
  const next = [...markers].sort((a, b) => a.sample - b.sample).map((m, i) => ({ ...m, id: `m${i + 1}` }));
  return withMarkers(project, next);
}

/** Segment i runs from marker i to marker i+1, the last one to totalSamples (invariant 3). */
export function getSegments(project: Project): Segment[] {
  const { markers } = project;
  return markers.map((m, i) => ({
    index: i,
    markerId: m.id,
    start: m.sample,
    end: i + 1 < markers.length ? markers[i + 1]!.sample : project.source.totalSamples,
    title: m.title,
    artist: m.artist,
    comment: m.comment ?? null,
    excluded: m.excluded,
  }));
}

export function secondsToSample(seconds: number, sampleRate: number): number {
  return Math.round(seconds * sampleRate);
}

export function sampleToSeconds(sample: number, sampleRate: number): number {
  return sample / sampleRate;
}
