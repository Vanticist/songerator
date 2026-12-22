/** Shown while there are split suggestions: count, the selected one's details, and bulk actions. */
import type { Suggestion } from '../../../core/model';
import { ToolbarButton } from './ToolbarButton';

interface Props {
  suggestions: Suggestion[];
  selected: number | null;
  onAcceptAll: () => void;
  onClear: () => void;
}

export function SuggestionBar({ suggestions, selected, onAcceptAll, onClear }: Props) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-3 border-b border-line bg-slate-800/40 px-3 text-sm" data-testid="suggestion-bar">
      <span className="text-gray-300">
        {suggestions.length} suggested split{suggestions.length === 1 ? '' : 's'}
        {suggestions.some((x) => x.origin === 'ai') && <span className="text-cyan-300"> from the AI</span>}
      </span>
      {selected !== null &&
        (() => {
          const x = suggestions.find((g) => g.sample === selected);
          return x ? (
            <span className="truncate text-xs text-gray-300" data-testid="suggestion-detail">
              {x.title ? `“${x.title}” · ` : ''}
              {x.reason}
            </span>
          ) : null;
        })()}
      <span className="text-xs text-gray-500">Tab to go through them · A accept · R reject · drag to move · P to listen</span>
      <span className="flex-1" />
      <ToolbarButton onClick={onAcceptAll} title="Turn every suggestion into a marker (Shift+A)">
        Accept all
      </ToolbarButton>
      <ToolbarButton onClick={onClear} title="Remove all suggestions">
        Clear
      </ToolbarButton>
    </div>
  );
}
