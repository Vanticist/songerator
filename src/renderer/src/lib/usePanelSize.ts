/**
 * A panel size the user sets by dragging its edge, remembered across restarts (localStorage
 * lives in the app's user data folder).
 */
import { useCallback, useState } from 'react';

const KEY = (id: string) => `sg.panel.${id}`;

export interface PanelSize {
  size: number;
  min: number;
  max: number;
  /** Set while dragging; `commit` stores it. */
  set: (px: number) => void;
  commit: () => void;
}

export function usePanelSize(id: string, initial: number, min: number, max: number): PanelSize {
  const clamp = useCallback((v: number) => Math.round(Math.min(max, Math.max(min, v))), [min, max]);
  const [size, setSize] = useState(() => {
    const saved = Number(localStorage.getItem(KEY(id)));
    return clamp(saved > 0 ? saved : initial);
  });
  const set = useCallback((px: number) => setSize(clamp(px)), [clamp]);
  const commit = useCallback(() => setSize((s) => (localStorage.setItem(KEY(id), String(s)), s)), [id]);
  return { size: clamp(size), min, max, set, commit };
}
