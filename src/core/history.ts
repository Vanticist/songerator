/**
 * Undo/redo over immutable states (FR-11). Every edit pushes a whole new state;
 * since states share structure, this is cheap.
 */
export interface HistoryEntry<T> {
  state: T;
  /** Short description of the edit that produced this state, e.g. "Add marker". */
  label: string;
}

export class History<T> {
  private past: HistoryEntry<T>[] = [];
  private future: HistoryEntry<T>[] = [];
  private current: HistoryEntry<T>;

  constructor(
    initial: T,
    private readonly limit = 1000,
  ) {
    this.current = { state: initial, label: 'Open' };
  }

  get state(): T {
    return this.current.state;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoLabel(): string | null {
    return this.canUndo ? this.current.label : null;
  }

  get redoLabel(): string | null {
    return this.future.at(-1)?.label ?? null;
  }

  push(state: T, label: string): void {
    if (state === this.current.state) return;
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.current = { state, label };
    this.future = [];
  }

  undo(): T | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(this.current);
    this.current = prev;
    return prev.state;
  }

  redo(): T | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(this.current);
    this.current = next;
    return next.state;
  }

  /** Replace the current state without making an undo step (e.g. a settings change or background hash). */
  replace(state: T): void {
    this.current = { ...this.current, state };
  }
}
