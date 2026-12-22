/**
 * The edge between two panels: drag it to resize, double-click to go back to the default.
 * `edge` says which side of the resized panel the handle is on.
 */
import { useRef } from 'react';
import type { PanelSize } from '../lib/usePanelSize';

interface Props {
  panel: PanelSize;
  edge: 'top' | 'bottom' | 'left' | 'right';
  initial: number;
  testId?: string;
  label: string;
}

export function ResizeHandle({ panel, edge, initial, testId, label }: Props) {
  const start = useRef<{ at: number; size: number } | null>(null);
  const vertical = edge === 'top' || edge === 'bottom';
  // Dragging away from the panel makes it bigger.
  const sign = edge === 'bottom' || edge === 'right' ? 1 : -1;
  const coord = (e: React.PointerEvent) => (vertical ? e.clientY : e.clientX);
  return (
    <div
      role="separator"
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      aria-label={label}
      aria-valuenow={panel.size}
      aria-valuemin={panel.min}
      aria-valuemax={panel.max}
      title={`${label}: drag to resize, double-click to reset`}
      data-testid={testId}
      className={`group relative z-10 shrink-0 ${vertical ? 'h-1 cursor-row-resize' : 'w-1 cursor-col-resize'} bg-line hover:bg-accent-500/60 active:bg-accent-500`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { at: coord(e), size: panel.size };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (s) panel.set(s.size + sign * (coord(e) - s.at));
      }}
      onPointerUp={() => {
        start.current = null;
        panel.commit();
      }}
      onDoubleClick={() => {
        panel.set(initial);
        panel.commit();
      }}
    />
  );
}
