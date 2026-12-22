/** The application menu. Most accelerators are handled in the renderer (see useShortcuts). */
import { Menu, type MenuItemConstructorOptions } from 'electron';
import { IPC, type MenuCommand } from '../shared/api.js';
import { send } from './appState.js';

export function buildMenu(): void {
  const command = (c: MenuCommand) => () => send(IPC.command, c);
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        { label: 'Home', click: command('home') },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: command('open') },
        { label: 'Open Album…', accelerator: 'CmdOrCtrl+Shift+O', click: command('openAlbum') },
        { label: 'Open Link…', accelerator: 'CmdOrCtrl+L', registerAccelerator: false, click: command('openLink') },
        { label: 'Save Album', accelerator: 'CmdOrCtrl+S', click: command('save') },
        { label: 'Save Album As…', accelerator: 'CmdOrCtrl+Shift+S', click: command('saveAs') },
        { type: 'separator' },
        // Handled in the renderer, so it also works from text fields and in tests.
        { label: 'Export Album…', accelerator: 'CmdOrCtrl+E', registerAccelerator: false, click: command('export') },
        { label: 'Import / Export Markers…', accelerator: 'CmdOrCtrl+I', registerAccelerator: false, click: command('markers') },
        { label: 'Suggest Splits…', accelerator: 'CmdOrCtrl+G', registerAccelerator: false, click: command('suggest') },
        { label: 'Lyrics…', accelerator: 'CmdOrCtrl+Shift+L', registerAccelerator: false, click: command('lyrics') },
        { label: 'Chords and Beats', accelerator: 'CmdOrCtrl+J', registerAccelerator: false, click: command('jam') },
        { label: 'Instruments (mute or solo)', accelerator: 'CmdOrCtrl+T', registerAccelerator: false, click: command('stems') },
        { label: 'Catalogue…', accelerator: 'CmdOrCtrl+K', registerAccelerator: false, click: command('catalogue') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        // The renderer handles Ctrl+Z / Ctrl+Y itself so text fields keep their own undo.
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', registerAccelerator: false, click: command('undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Y', registerAccelerator: false, click: command('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
