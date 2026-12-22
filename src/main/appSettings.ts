/** App-wide preferences (not per project), stored as JSON in Electron's userData folder. */
import { app } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface AppSettings {
  /** Parent folder for exports. */
  exportDir?: string;
  addToAppleMusic: boolean;
  /** Also write the album as one file with chapters and a CUE sheet (FR-14). */
  exportOneFile?: boolean;
  /** m4a for music players, m4b for audiobook players. */
  oneFileFormat?: 'm4a' | 'm4b';
  /** Apple Music's "Automatically Add to Music" folder, once found or chosen. */
  appleMusicWatchFolder?: string;
  /** Jam mode: 'auto' uses a graphics card when one is faster; 'cpu' never does. */
  jamDevice?: 'auto' | 'cpu';
  /** The user's own setlist.fm API key (kept on this computer only). */
  setlistFmApiKey?: string;
}

const DEFAULTS: AppSettings = { addToAppleMusic: true };
let cache: AppSettings | null = null;

const file = () => join(app.getPath('userData'), 'settings.json');

export async function getSettings(): Promise<AppSettings> {
  if (cache) return cache;
  try {
    cache = { ...DEFAULTS, ...(JSON.parse(await readFile(file(), 'utf8')) as Partial<AppSettings>) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

export async function updateSettings(fields: Partial<AppSettings>): Promise<AppSettings> {
  cache = { ...(await getSettings()), ...fields };
  await writeFile(file(), JSON.stringify(cache, null, 2), 'utf8');
  return cache;
}
