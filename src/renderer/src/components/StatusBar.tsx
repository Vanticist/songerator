/** The status bar: project file, audio format, track count, transcription, AI mode, save state. */
import type { SessionState } from '../../../shared/api';
import { formatSample } from '../lib/format';

const api = window.api;

interface Props {
  state: SessionState | null;
  /** Fraction done while a transcript is being made, else null. */
  transcribing: number | null;
  onAiMode: (mode: 'propose' | 'apply') => void;
}

export function StatusBar({ state, transcribing, onAiMode }: Props) {
  const project = state?.project;
  return (
    <div className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-sunken px-3 text-xs text-gray-500 tabular">
      {state && project ? (
        <>
          <span title={state.projectPath ?? project.source.path} data-testid="status-name">
            {state.isAlbum
              ? project.album.title || (state.projectPath?.split(/[\\/]/).pop() ?? 'Untitled album')
              : `Listening · ${project.source.path.split(/[\\/]/).pop()}`}
          </span>
          <span>
            {project.source.sampleRate / 1000} kHz · {project.source.bitDepth}-bit · {project.source.channels} ch ·{' '}
            {formatSample(project.source.totalSamples, project.source.sampleRate)}
          </span>
          {state.isAlbum && <span>{project.markers.filter((m) => !m.excluded).length} tracks</span>}
          {transcribing !== null && (
            <span className="flex items-center gap-2 text-accent-300" data-testid="transcribe-status">
              Transcribing {Math.round(transcribing * 100)}%
              <button className="text-gray-400 hover:text-gray-200" onClick={() => void api.cancelTranscribe()}>
                Stop
              </button>
            </span>
          )}
          <span className="flex-1" />
          {state.isAlbum && (
            <label className="flex items-center gap-1" title="What an AI connected through the MCP server may do with this project">
              AI markers:
              <select
                tabIndex={-1}
                data-testid="ai-mode"
                value={project.settings.aiMarkerMode}
                onChange={(e) => onAiMode(e.target.value as 'propose' | 'apply')}
                className="rounded bg-transparent text-gray-400 hover:text-gray-200"
              >
                <option value="propose" className="bg-surface">
                  Propose only
                </option>
                <option value="apply" className="bg-surface">
                  Apply directly
                </option>
              </select>
            </label>
          )}
          {state.saveError ? (
            <span className="text-red-400">Save failed: {state.saveError}</span>
          ) : (
            state.isAlbum && (
              <span data-testid="save-status" className={state.dirty ? 'text-amber-300' : ''}>
                {state.dirty ? (state.projectPath ? 'Unsaved changes' : 'Not saved yet') : 'Saved'}
              </span>
            )
          )}
        </>
      ) : (
        <span>No project open</span>
      )}
    </div>
  );
}
