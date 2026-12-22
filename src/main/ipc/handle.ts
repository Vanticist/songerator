/**
 * handle(): register the main-process side of a window.api method. Argument and result types
 * come from the Api interface (src/shared/api.ts), so the UI and main process cannot drift apart.
 */
import { ipcMain } from 'electron';
import { IPC, type Api } from '../../shared/api.js';

type Fn = (...args: never[]) => unknown;
type Method = { [K in keyof Api & keyof typeof IPC]: Api[K] extends Fn ? K : never }[keyof Api & keyof typeof IPC];

export function handle<K extends Method>(name: K, fn: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Awaited<ReturnType<Api[K]>>): void {
  ipcMain.handle(IPC[name], (_e, ...args: unknown[]) => fn(...(args as Parameters<Api[K]>)));
}
