/** Helpers for driving the built Electron app with Playwright. Run `electron-vite build` first. */
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import electronPath from 'electron';

const electronBinary = electronPath as unknown as string;

/**
 * Set SG_APP_EXE to a packaged build (e.g. release/win-unpacked/Songerator.exe) to run
 * the tests against it instead of the development build in out/.
 */
export const APP_EXE = process.env.SG_APP_EXE || null;

/** How to start the app: the packaged exe, or Electron with this folder. */
export function appCommand(extraArgs: string[] = []): { command: string; args: string[] } {
  if (APP_EXE) return { command: APP_EXE, args: extraArgs };
  return { command: electronBinary, args: ['.', ...extraArgs] };
}

export interface Launched {
  app: ElectronApplication;
  page: Page;
}

/**
 * Launch the app with everything it writes kept beside `projectsDir`: app settings (userData),
 * exports, and a stand-in Music folder for Apple Music's watch folder. Explorer is never opened.
 */
export async function launch(projectsDir: string, env: Record<string, string> = {}): Promise<Launched> {
  const base = dirname(projectsDir);
  const cmd = appCommand();
  const app = await electron.launch({
    ...(APP_EXE ? { executablePath: APP_EXE } : {}),
    args: cmd.args,
    env: {
      ...process.env,
      SG_PROJECTS_DIR: projectsDir,
      SG_USER_DATA: join(base, 'userdata'),
      SG_EXPORT_DIR: join(base, 'exports'),
      SG_MUSIC_DIR: join(base, 'Music'),
      SG_LIBRARY_DIR: join(base, 'library'),
      // Saving an album never opens a file dialog: it goes into <base>/albums.
      SG_TEST_SAVE_DIR: join(base, 'albums'),
      // Closing with unsaved work answers the Save / Don't save / Cancel question with Don't save.
      SG_TEST_UNSAVED: 'discard',
      SG_NO_SHELL: '1',
      // The real Apple Music may be running; never wait on it for a test folder.
      SG_APPLE_MUSIC_RUNNING: '0',
      ...env,
    },
  });
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!(window as unknown as { __sgTest?: unknown }).__sgTest);
  return { app, page };
}

/**
 * Open a file through the renderer, as a drop or the Open dialog would. A recording opens as
 * an album (as Make an album does, without the naming step) unless `listen`. Resolves when the
 * waveform is drawn.
 */
export async function openInApp(page: Page, path: string, opts: { listen?: boolean } = {}): Promise<void> {
  await page.evaluate(
    ([p, listen]) => (window as unknown as { __sgTest: { open: (p: string, o: object) => Promise<void> } }).__sgTest.open(p, listen ? {} : { asAlbum: {} }),
    [path, opts.listen] as const,
  );
  await expect(page.getByTestId('waveform')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
}

/** Save the album with the toolbar's Save button (into <base>/albums, see launch). Resolves when saved. */
export async function saveInApp(page: Page): Promise<void> {
  await page.getByTestId('toolbar-save').click();
  await expect(page.getByTestId('save-status')).toHaveText('Saved');
}

/** Where saveInApp puts an album: <base>/albums/<name>.sgtr. */
export const albumPath = (projectsDir: string, name: string) => join(dirname(projectsDir), 'albums', `${name}.sgtr`);

export async function tempDir(prefix: string): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
}

/** Track start samples as the UI shows them. */
export async function uiStarts(page: Page): Promise<number[]> {
  return page.getByTestId('track-row').evaluateAll((rows) => rows.map((r) => Number((r as HTMLElement).dataset.start)));
}

/** Marker samples as the project file on disk has them. */
export async function fileStarts(projectPath: string): Promise<number[]> {
  try {
    const p = JSON.parse(await readFile(projectPath, 'utf8')) as { markers: { sample: number }[] };
    return p.markers.map((m) => m.sample);
  } catch {
    return [];
  }
}
