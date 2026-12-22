/**
 * The toolbar, grouped like a video editor's: file and workspace on the left, transport in the
 * middle, the album's tools, zoom, and Save / Export on the right. Icons are Lucide (ISC); each
 * button's tooltip names it and its shortcut.
 */
import {
  CircleHelp,
  FolderOpen,
  House,
  Library,
  Link,
  ListPlus,
  Magnet,
  MicVocal,
  Pause,
  Play,
  Redo2,
  Save,
  Scissors,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Undo2,
  Upload,
  WandSparkles,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Disc3,
  Headphones,
} from 'lucide-react';
import type { Project, SessionState } from '../../../shared/api';
import type { Player } from '../lib/player';
import { jumpTarget } from '../lib/splits';
import { SPEEDS } from '../lib/useShortcuts';
import { TimeDisplay } from './TimeDisplay';
import { ICON, ToolbarButton, ToolbarDivider } from './ToolbarButton';

interface Props {
  project: Project | undefined;
  state: SessionState | null;
  /** The workspace shown: Listen (experience it) or Album (split, name, export). */
  view: 'listen' | 'album';
  player: Player;
  sampleRate: number;
  commands: (c: string) => void;
  onOpen: () => void;
  onHome: () => void;
  onView: (v: 'listen' | 'album') => void;
  onMakeAlbum: () => void;
  onAddMarker: () => void;
  onToggleSnap: () => void;
  onZoom: (factor: number) => void;
  onFit: () => void;
  onHelp: () => void;
}

export function Toolbar(props: Props) {
  const { project, state, view, player, sampleRate, commands, onOpen, onHome, onView, onMakeAlbum, onAddMarker, onToggleSnap, onZoom, onFit, onHelp } = props;
  const album = view === 'album';
  const none = !project;
  const jump = (dir: -1 | 1) => {
    if (!project) return;
    const to = jumpTarget(project.markers, player.position, project.source.totalSamples, dir, sampleRate);
    if (to !== null) player.seek(to);
  };
  const tab = (v: 'listen' | 'album', label: string, Icon: typeof Play) => (
    <button
      tabIndex={-1}
      data-testid={`view-${v}`}
      onClick={() => onView(v)}
      aria-pressed={view === v}
      className={`inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-sm transition-colors ${view === v ? 'bg-raised text-white shadow-sm' : 'text-gray-400 hover:text-gray-200'}`}
    >
      <Icon {...ICON} size={14} />
      {label}
    </button>
  );
  // The start screen: only ways in, and help.
  if (!project)
    return (
      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-line bg-surface px-2">
        <ToolbarButton icon={FolderOpen} label="Open" onClick={onOpen} title="Open a recording or album (Ctrl+O)" />
        <ToolbarButton icon={Link} label="Link…" onClick={() => commands('openLink')} title="Open a YouTube or other web link (Ctrl+L, or paste a link)" />
        <div className="flex-1" />
        <ToolbarButton icon={CircleHelp} label="Keyboard shortcuts" onClick={onHelp} title="(?)" />
      </div>
    );
  return (
    <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-line bg-surface px-2">
      {project && <ToolbarButton icon={House} label="Home" onClick={onHome} title="Back to the start screen" />}
      <ToolbarButton icon={FolderOpen} label="Open" onClick={onOpen} title="Open a recording or album (Ctrl+O)" />
      <ToolbarButton icon={Link} label="Link…" onClick={() => commands('openLink')} title="Open a YouTube or other web link (Ctrl+L, or paste a link)" />
      {state?.isAlbum ? (
        <div className="ml-2 flex rounded-md bg-sunken p-0.5" title="Listen to it, or work on the album">
          {tab('listen', 'Listen', Headphones)}
          {tab('album', 'Album', Disc3)}
        </div>
      ) : (
        project && (
          <span className="ml-2">
            <ToolbarButton icon={Disc3} onClick={onMakeAlbum} title="Split this recording into songs, name them and export an album" variant="primary">
              Make an album…
            </ToolbarButton>
          </span>
        )
      )}
      <ToolbarDivider />
      {album && (
        <>
          <ToolbarButton
            icon={Undo2}
            label="Undo"
            onClick={() => commands('undo')}
            title={`${state?.undoLabel ?? 'Nothing to undo'} (Ctrl+Z)`}
            disabled={!state?.canUndo}
          />
          <ToolbarButton
            icon={Redo2}
            label="Redo"
            onClick={() => commands('redo')}
            title={`${state?.redoLabel ?? 'Nothing to redo'} (Ctrl+Y)`}
            disabled={!state?.canRedo}
          />
          <ToolbarDivider />
        </>
      )}

      {/* Transport */}
      <ToolbarButton icon={SkipBack} label="Previous split" onClick={() => jump(-1)} title="Jump to the previous split (↑)" disabled={none} />
      <button
        tabIndex={-1}
        aria-label={player.playing ? 'Pause' : 'Play'}
        title={`${player.playing ? 'Pause' : 'Play'} · Space`}
        disabled={none}
        onClick={() => player.toggle()}
        data-testid="play"
        className="mx-0.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-gray-900 transition-colors hover:bg-white disabled:opacity-35"
      >
        {player.playing ? <Pause {...ICON} fill="currentColor" /> : <Play {...ICON} fill="currentColor" className="translate-x-px" />}
      </button>
      <ToolbarButton icon={SkipForward} label="Next split" onClick={() => jump(1)} title="Jump to the next split (↓)" disabled={none} />
      {project && (
        <span className="ml-1.5">
          <TimeDisplay player={player} sampleRate={sampleRate} />
        </span>
      )}
      <select
        tabIndex={-1}
        title="Playback speed ([ and ])"
        aria-label="Playback speed"
        disabled={none}
        value={player.rate}
        onChange={(e) => player.setRate(Number(e.target.value))}
        className="ml-1 h-7 w-[52px] rounded-md bg-transparent px-1 text-sm text-gray-300 hover:bg-white/8 disabled:opacity-35"
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s} className="bg-surface">
            {s}×
          </option>
        ))}
      </select>
      <ToolbarDivider />

      {album && (
        <>
          <ToolbarButton icon={Scissors} label="Split" onClick={onAddMarker} title="Split at the playhead (M); Shift+M splits at the mouse" disabled={none} />
          <ToolbarButton
            icon={Magnet}
            label="Snap"
            onClick={onToggleSnap}
            title="Snap splits to the nearest zero crossing within 5 ms (Shift+S)"
            disabled={none}
            variant="toggle"
            active={project?.settings.snapToZeroCrossing}
          />
          <ToolbarButton
            icon={WandSparkles}
            label="Suggest…"
            onClick={() => commands('suggest')}
            title="Suggest splits at quiet gaps (Ctrl+G)"
            disabled={none}
          />
          <ToolbarButton
            icon={ListPlus}
            label="Markers…"
            onClick={() => commands('markers')}
            title="Import or export splits: tracklist, CUE sheet, Audacity labels (Ctrl+I)"
            disabled={none}
          />
          <ToolbarButton
            icon={Library}
            label="Catalogue…"
            onClick={() => commands('catalogue')}
            title="Match the setlist (setlist.fm), link recordings (MusicBrainz) (Ctrl+K)"
            disabled={none}
          />
        </>
      )}
      <ToolbarButton icon={MicVocal} label="Lyrics…" onClick={() => commands('lyrics')} title="Transcribe the lyrics (Ctrl+Shift+L)" disabled={none} />
      {!album && (
        <ToolbarButton
          icon={SlidersHorizontal}
          label="Instruments"
          onClick={() => commands('stems')}
          title="Mute or solo vocals, drums, bass, guitar, keys (Ctrl+T)"
          disabled={none}
        />
      )}
      <ToolbarDivider />
      <ToolbarButton icon={ZoomOut} label="Zoom out" onClick={() => onZoom(2)} title="(−)" disabled={none} />
      <ToolbarButton icon={ZoomIn} label="Zoom in" onClick={() => onZoom(0.5)} title="(+, or Ctrl+wheel at the mouse)" disabled={none} />
      <ToolbarButton icon={Maximize2} label="Fit" onClick={onFit} title="Show the whole recording (0)" disabled={none} />
      <div className="flex-1" />
      {state?.isAlbum && (
        <ToolbarButton
          icon={Save}
          label="Save"
          testId="toolbar-save"
          onClick={() => commands('save')}
          title={state.dirty ? 'Unsaved changes (Ctrl+S)' : 'Saved (Ctrl+S)'}
          variant="toggle"
          active={state.dirty}
        />
      )}
      {album && (
        <span className="ml-1">
          <ToolbarButton icon={Upload} onClick={() => commands('export')} title="Export the album as Apple Lossless (Ctrl+E)" disabled={none} variant="primary">
            Export…
          </ToolbarButton>
        </span>
      )}
      <ToolbarButton icon={CircleHelp} label="Keyboard shortcuts" onClick={onHelp} title="(?)" />
    </div>
  );
}
