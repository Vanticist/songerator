/** How the app names itself to web services (one place, so a rename is one change). */
import { app } from 'electron';
import { APP_NAME } from '../core/appName.js';

export { APP_NAME };

/** "Name/version", as MusicBrainz, setlist.fm and lrclib.net ask apps to identify themselves. */
export function userAgent(): string {
  return `${APP_NAME.replace(/\s+/g, '')}/${app.getVersion()}`;
}
