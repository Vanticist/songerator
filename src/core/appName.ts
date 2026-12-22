/** The app's name, and its folder inside Documents or Music. */
import { join } from 'node:path';

import { APP_NAME } from './names.js';

export { APP_NAME };

/** The app's folder inside `parent` (Documents, Music). */
export function appFolder(parent: string): string {
  return join(parent, APP_NAME);
}
