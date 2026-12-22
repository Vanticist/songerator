/**
 * The MCP tools that change a project. AI markers are proposals unless the user set
 * "AI markers: Apply directly"; every change is one undo step, and the app shows a notice.
 */
import type { AlbumFields } from '../core/session.js';
import { formatTime } from '../core/time.js';
import { r3 } from './format.js';
import type { ProjectAccess } from './projects.js';
import type { MarkerSpec, ProposedMarker, TrackFields } from './service.js';

export class ProjectEdits {
  constructor(
    private readonly access: ProjectAccess,
    private readonly onActivity?: (message: string) => void,
  ) {}

  private notify(client: string | undefined, what: string): void {
    this.onActivity?.(`${client || 'The AI'} ${what}`);
  }

  async proposeMarkers(a: { projectId: string; markers: ProposedMarker[]; replace?: boolean; client?: string }) {
    if (!Array.isArray(a.markers) || !a.markers.length) throw new Error('markers must be a non-empty list of {time, title, reason}');
    return this.access.with(a.projectId, (s, live) => {
      const r = s.suggestions.propose(
        a.markers.map((m) => ({ seconds: Number(m.time), title: m.title, reason: m.reason, confidence: m.confidence })),
        { replace: a.replace ?? true, by: a.client },
      );
      if (live && r.added.length) this.notify(a.client, `proposed ${r.added.length} split${r.added.length === 1 ? '' : 's'}. Review them with Tab, A and R.`);
      const sr = s.wav.sampleRate;
      return {
        added: r.added.map((x) => ({ time: r3(x.sample / sr), timeText: formatTime(x.sample / sr), title: x.title ?? null })),
        skipped: r.skipped,
        shownInApp: live,
        message: live
          ? `${r.added.length} suggestion(s) are now shown in the app for the user to accept or reject.`
          : `${r.added.length} suggestion(s) saved to the project; the user will see them when they open it in Songerator.`,
      };
    });
  }

  async setMarkers(a: { projectId: string; markers: MarkerSpec[]; replace?: boolean; client?: string }) {
    if (!Array.isArray(a.markers) || !a.markers.length) throw new Error('markers must be a non-empty list of {time, title}');
    return this.access.with(a.projectId, async (s, live) => {
      if (s.project.settings.aiMarkerMode !== 'apply') {
        throw new Error(
          'This project is set to "AI markers: Propose only", so set_markers is not allowed. Use propose_markers instead; ' +
            'the user reviews the suggestions in the app. (The user can switch to "Apply directly" in the app\'s status bar.)',
        );
      }
      const r = await s.imports.apply(
        { markers: a.markers.map((m) => ({ seconds: Number(m.time), title: m.title ?? '', artist: m.artist ?? undefined, excluded: m.excluded })), album: {} },
        { mode: a.replace === false ? 'add' : 'replace', origin: 'ai', label: `${a.client ?? 'AI'}: set ${a.markers.length} markers` },
      );
      if (live) this.notify(a.client, `set ${r.imported} markers. Ctrl+Z undoes it.`);
      return {
        applied: r.imported,
        outsideRecording: r.outside,
        tracks: s.project.markers.length,
        undoable: live ? 'Ctrl+Z in the app' : 'not (the app was closed)',
      };
    });
  }

  async setMetadata(a: { projectId: string; album?: AlbumFields; tracks?: TrackFields[]; client?: string }) {
    return this.access.with(a.projectId, (s, live) => {
      const markers = s.project.markers;
      const tracks = (a.tracks ?? []).map((t) => {
        const m = t.markerId ? markers.find((x) => x.id === t.markerId) : t.track !== undefined ? markers[t.track - 1] : undefined;
        if (!m) throw new Error(`No track ${t.markerId ?? t.track}; the project has ${markers.length} tracks (numbered from 1)`);
        return { id: m.id, title: t.title, artist: t.artist, comment: t.comment, excluded: t.excluded };
      });
      const album = a.album ? { title: a.album.title, albumArtist: a.album.albumArtist, year: a.album.year, genre: a.album.genre } : undefined;
      const before = s.state.revision;
      s.album.updateMetadata(album, tracks, `${a.client ?? 'AI'}: edit metadata`);
      const changed = s.state.revision !== before;
      if (live && changed) this.notify(a.client, 'updated titles and album details. Ctrl+Z undoes it.');
      return { changed, tracks: markers.length };
    });
  }
}
