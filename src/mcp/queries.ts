/** The read-only MCP tools: projects, analysis, loudness, transcript, export preview. */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { downsampleEnvelope, findApplause, findSilences, loudnessWindow, suggestSplits } from '../core/analysis.js';
import { buildExportPlan } from '../core/exportPlan.js';
import { chordName } from '../core/jam/chords.js';
import { buildGrid, mergePieces } from '../core/jam/grid.js';
import { getSegments, type Project } from '../core/model.js';
import { samePath } from '../core/paths.js';
import { formatTime } from '../core/time.js';
import { r3 } from './format.js';
import { readAlbumFile, isLegacyProject } from '../core/albumFile.js';
import { nameOf, OPEN_ID, type ProjectAccess } from './projects.js';

/** What list_projects shows of an album file, read without opening its recording. */
async function summary(file: string): Promise<Pick<Project, 'source' | 'album' | 'markers'>> {
  if (isLegacyProject(file)) return JSON.parse(await readFile(file, 'utf8')) as Project;
  const f = await readAlbumFile(file);
  return { source: f.recording, album: { ...f.album, coverArt: null }, markers: f.markers };
}

export class ProjectQueries {
  constructor(
    private readonly access: ProjectAccess,
    private readonly exportDir: () => Promise<string>,
  ) {}

  async listProjects() {
    const open = this.access.openId();
    const projects = [];
    for (const f of await this.access.allFiles()) {
      try {
        const live = !!open && (f === OPEN_ID ? open === OPEN_ID : open !== OPEN_ID && samePath(open, f));
        const p = live ? await this.access.with(f, (s) => s.project) : await summary(f);
        const seconds = p.source.totalSamples / p.source.sampleRate;
        projects.push({
          projectId: f,
          name: nameOf(f === OPEN_ID ? null : f),
          album: p.album.title || null,
          artist: p.album.albumArtist || null,
          duration: formatTime(seconds),
          durationSec: r3(seconds),
          tracks: p.markers.length,
          openInApp: live,
          ...(f === OPEN_ID ? { unsaved: true } : {}),
        });
      } catch {
        /* not a readable album */
      }
    }
    return { projects };
  }

  async getProject({ projectId }: { projectId: string }) {
    return this.access.with(projectId, async (s, live) => {
      const p = s.project;
      const sr = p.source.sampleRate;
      const jam = await s.jam.get();
      const stems = new Set((await s.stems.list()).map((t) => t.trackId));
      const hasChords = (i: number) => {
        const start = p.markers[i]!.sample / sr;
        const end = (p.markers[i + 1]?.sample ?? p.source.totalSamples) / sr;
        return (jam?.pieces ?? []).filter((x) => x.start >= start - 0.01 && x.end <= end + 0.01).reduce((n, x) => n + x.end - x.start, 0) >= end - start - 0.05;
      };
      return {
        projectId: s.state.projectPath ?? OPEN_ID,
        name: nameOf(s.state.projectPath),
        openInApp: live,
        source: {
          file: basename(p.source.path),
          duration: formatTime(p.source.totalSamples / sr),
          durationSec: r3(p.source.totalSamples / sr),
          sampleRate: sr,
          channels: p.source.channels,
          bitDepth: p.source.bitDepth,
        },
        album: {
          title: p.album.title,
          albumArtist: p.album.albumArtist,
          year: p.album.year,
          genre: p.album.genre,
          hasCoverArt: !!p.album.coverArt,
          setlist: p.album.setlist ?? null,
        },
        aiMarkerMode: p.settings.aiMarkerMode,
        tracks: getSegments(p).map((g) => ({
          track: g.index + 1,
          markerId: g.markerId,
          start: r3(g.start / sr),
          startText: formatTime(g.start / sr),
          duration: formatTime((g.end - g.start) / sr),
          title: g.title,
          artist: g.artist,
          comment: g.comment,
          excluded: g.excluded,
          origin: p.markers[g.index]!.origin,
          link: p.markers[g.index]!.link ?? null,
          chords: hasChords(g.index),
          stems: stems.has(g.markerId),
        })),
        suggestions: p.suggestions.map((x) => ({
          time: r3(x.sample / sr),
          timeText: formatTime(x.sample / sr),
          title: x.title ?? null,
          reason: x.reason,
          confidence: x.confidence,
          origin: x.origin,
        })),
      };
    });
  }

  async getAnalysis(a: { projectId: string; start?: number; end?: number; thresholdDb?: number; minSilenceSec?: number }) {
    return this.access.with(a.projectId, async (s) => {
      const an = await s.analysis.get();
      const sr = an.sampleRate;
      const total = an.totalSamples / sr;
      const start = Math.max(0, a.start ?? 0);
      const end = Math.min(total, a.end ?? total);
      if (!(end > start)) throw new Error(`Empty range ${start}–${end}; the recording is ${r3(total)} s long`);
      const thresholdDb = a.thresholdDb ?? s.project.settings.suggestThresholdDb;
      const minSilenceSec = a.minSilenceSec ?? s.project.settings.suggestMinSilenceSec;
      const inRange = (x: { start: number; end: number }) => x.end / sr > start && x.start / sr < end;
      return {
        range: { start: r3(start), end: r3(end) },
        notes:
          'Levels are dBFS (0 = full scale). Silences are runs quieter than thresholdDb for at least minSilenceSec; "quietest" is the best split point inside one. ' +
          'Applause ranges are loud broadband noise without pitch (heuristic): a song usually ends just before one and the next starts after it. ' +
          'Live recordings with crowd noise may need thresholdDb around -30. Use get_loudness_window to place a split precisely.',
        settings: { thresholdDb, minSilenceSec },
        envelope: { start: r3(start), secondsPerValue: 1, dbfs: downsampleEnvelope(an, 1, Math.round(start * sr), Math.round(end * sr)) },
        silences: findSilences(an, { thresholdDb, minSilenceSec })
          .filter(inRange)
          .map((x) => ({ start: r3(x.start / sr), end: r3(x.end / sr), duration: r3((x.end - x.start) / sr), minDb: x.minDb, quietest: r3(x.quietest / sr) })),
        applause: findApplause(an)
          .filter(inRange)
          .map((x) => ({ start: r3(x.start / sr), end: r3(x.end / sr), duration: r3((x.end - x.start) / sr) })),
        detectorSuggestions: suggestSplits(
          an,
          { thresholdDb, minSilenceSec },
          s.project.markers.map((m) => m.sample),
        )
          .filter((x) => x.sample / sr >= start && x.sample / sr < end)
          .map((x) => ({ time: r3(x.sample / sr), timeText: formatTime(x.sample / sr), reason: x.reason, confidence: x.confidence })),
      };
    });
  }

  async getLoudnessWindow(a: { projectId: string; start: number; end: number; resolutionMs?: number }) {
    return this.access.with(a.projectId, async (s) => {
      const wav = s.wav;
      const sr = wav.sampleRate;
      const res = Math.max(1, Math.min(1000, a.resolutionMs ?? 10));
      const s0 = Math.max(0, Math.round(a.start * sr));
      const s1 = Math.min(wav.totalSamples, Math.round(a.end * sr));
      if (!(s1 > s0)) throw new Error('end must be after start, inside the recording');
      if ((s1 - s0) / sr > 120) throw new Error('At most 120 s per call; use get_analysis for longer ranges');
      const bin = Math.max(1, Math.round((res / 1000) * sr));
      if ((s1 - s0) / bin > 12000) throw new Error('Too many values; use a coarser resolutionMs');
      const dbfs = await loudnessWindow(wav, s0, s1, bin);
      return { start: r3(s0 / sr), resolutionMs: r3((bin / sr) * 1000), dbfs };
    });
  }

  async previewExport({ projectId }: { projectId: string }) {
    const outDir = await this.exportDir();
    return this.access.with(projectId, (s) => {
      const p = s.project;
      const sr = p.source.sampleRate;
      const plan = buildExportPlan(p, outDir);
      const warnings: string[] = [];
      const untitled = p.markers.filter((m) => !m.excluded && !m.title.trim()).length;
      if (untitled) warnings.push(`${untitled} track(s) have no title and would be exported as "Track N"`);
      if (!p.album.title) warnings.push('The album has no title');
      if (!p.album.albumArtist) warnings.push('The album has no artist');
      for (const t of plan.tracks) {
        const sec = (t.end - t.start) / sr;
        if (sec < 20) warnings.push(`Track ${t.trackNumber} "${t.title}" is only ${sec.toFixed(1)} s long`);
        if (sec > 20 * 60) warnings.push(`Track ${t.trackNumber} "${t.title}" is ${formatTime(sec)} long; a split may be missing`);
      }
      if (p.suggestions.length) warnings.push(`${p.suggestions.length} suggestion(s) are still waiting for the user to accept or reject them`);
      return {
        albumFolder: plan.albumDir,
        tracks: plan.tracks.map((t) => ({
          track: `${t.trackNumber}/${t.trackTotal}`,
          file: t.fileName,
          title: t.title,
          artist: t.artist,
          start: formatTime(t.start / sr),
          duration: formatTime((t.end - t.start) / sr),
        })),
        excluded: p.markers.filter((m) => m.excluded).map((m) => ({ start: formatTime(m.sample / sr), title: m.title })),
        warnings,
        note: 'Only the user can export, from the app.',
      };
    });
  }

  async getChords(a: { projectId: string; track: number }) {
    return this.access.with(a.projectId, async (s) => {
      const ms = s.project.markers;
      const m = ms[a.track - 1];
      if (!m) throw new Error(`There is no track ${a.track}; the recording has ${ms.length}.`);
      const sr = s.wav.sampleRate;
      const start = m.sample / sr;
      const end = (ms[a.track]?.sample ?? s.wav.totalSamples) / sr;
      const grid = buildGrid(mergePieces(await s.jam.get()), start, end);
      if (!grid.bars.length) {
        throw new Error(`Track ${a.track} has no chords yet. The user can find them in the app with Jam (Ctrl+J), "Analyse this song".`);
      }
      const name = (label: string) => chordName(label) || 'N';
      return {
        track: a.track,
        title: m.title,
        tempoBpm: grid.meter.bpm === null ? null : Math.round(grid.meter.bpm),
        timeSignature: grid.meter.beatsPerBar === null ? null : `${grid.meter.beatsPerBar}/4`,
        bars: grid.bars.map((bar, i) => ({ bar: i + 1, start: r3(bar[0]!.time), chords: bar.map((c) => name(c.chord)).join(' ') })),
      };
    });
  }

  async getTranscript(a: { projectId: string; start?: number; end?: number }) {
    return this.access.with(a.projectId, async (s) => {
      const t = await s.lyrics.get();
      if (!t) {
        throw new Error(
          'This project has no transcript yet. The user can make one in the app with "Lyrics…" (whisper.cpp, runs locally); ' +
            'meanwhile use get_analysis and a setlist.',
        );
      }
      const start = a.start ?? 0;
      const end = a.end ?? t.totalSec;
      const sr = s.wav.sampleRate;
      const markers = s.project.markers;
      return {
        complete: t.doneSec >= t.totalSec - 0.01,
        transcribedUpTo: r3(t.doneSec),
        model: t.model,
        language: t.language,
        notes:
          'Segments are what whisper heard (lyrics and stage talk), with times that can be a second or two early. ' +
          'Bracketed items like [Music] are sound descriptions. Songs are often named after their most repeated line. ' +
          'Stage talk ("this next one is called …") often names the next song.',
        segments: t.segments
          .filter((x) => x.end > start && x.start < end)
          .map((x) => ({
            start: x.start,
            end: x.end,
            track: markers.findLastIndex((m) => m.sample / sr <= x.start) + 1,
            text: x.text,
            ...(x.nonSpeech ? { nonSpeech: true } : {}),
          })),
      };
    });
  }
}
