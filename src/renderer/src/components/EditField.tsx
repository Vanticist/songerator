/**
 * A text field edited in place: shows the stored value, commits on blur or Enter (one undo
 * step), Escape cancels. While not focused it always shows the current value, so undo and
 * edits from elsewhere (an AI, an import) appear at once.
 */
import { useRef, useState, type InputHTMLAttributes } from 'react';

interface Props {
  value: string;
  onCommit: (v: string) => void;
  testId: string;
  placeholder?: string;
  className?: string;
  inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode'];
  inputRef?: (el: HTMLInputElement | null) => void;
}

export function EditField({ value, onCommit, testId, placeholder, className, inputMode, inputRef }: Props) {
  // The text being typed; null while not editing.
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  return (
    <input
      ref={inputRef}
      data-testid={testId}
      value={draft ?? value}
      placeholder={placeholder}
      inputMode={inputMode}
      onFocus={() => setDraft(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const v = draft;
        setDraft(null);
        if (cancelled.current) cancelled.current = false;
        else if (v !== null && v !== value) onCommit(v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          cancelled.current = true;
          e.currentTarget.blur();
        }
        e.stopPropagation();
      }}
      className={className}
    />
  );
}
