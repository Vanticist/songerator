/** Windows-safe file and folder names (spec §7 "File names"). */
import { resolve } from 'node:path';

// Control characters are forbidden in Windows file names, so the range is intended.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Make one path component safe on Windows: forbidden characters become '-', trailing dots and spaces go. */
export function sanitizeName(name: string, fallback = 'Untitled'): string {
  let s = name
    .replace(FORBIDDEN, '-')
    .trim()
    .replace(/[. ]+$/, '');
  if (!s) s = fallback;
  if (RESERVED.test(s)) s = `${s}_`;
  return s;
}

/**
 * Shorten a name to at most maxUnits UTF-16 code units (what Windows' MAX_PATH counts),
 * without splitting a surrogate pair, never ending in a dot or space.
 */
export function truncateName(name: string, maxUnits: number): string {
  if (name.length <= maxUnits) return name;
  let out = '';
  for (const ch of name) {
    if (out.length + ch.length > maxUnits) break;
    out += ch;
  }
  return out.replace(/[. ]+$/, '') || Array.from(name)[0]!;
}

/** Windows paths compare case-insensitively. */
export function samePath(a: string, b: string): boolean {
  const ra = resolve(a);
  const rb = resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

export const MAX_PATH = 259; // 260 including the terminating NUL
