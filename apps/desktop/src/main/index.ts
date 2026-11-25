import { join, resolve } from 'node:path';

import { app, BrowserWindow, dialog, session } from 'electron';

import { allowScreenCapture } from './capture';
import { DeviceIdentity } from './identity';
import { registerIpc } from './ipc';
import { APP_ORIGIN, originOf } from './policy';
import { hardenSession, hardenWebContents, registerAppScheme, serveRenderer } from './security';

/** Set by `electron-vite dev`; packaged builds always load the bundled renderer. */
const devServerUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const rendererUrl = devServerUrl ?? `${APP_ORIGIN}/index.html`;
const rendererOrigin = originOf(rendererUrl);
// The dev server also needs its hot-reload WebSocket.
const allowedOrigins = devServerUrl
  ? [rendererOrigin, rendererOrigin.replace(/^http/, 'ws')]
  : [rendererOrigin];

// `--user-data-dir=<path>` runs an isolated profile, e.g. two members on one machine.
const userDataDir = app.commandLine.getSwitchValue('user-data-dir');
if (userDataDir) {
  app.setPath('userData', resolve(userDataDir));
}

registerAppScheme();
hardenWebContents();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', focusMainWindow);
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start).catch(fail);
}

async function start(): Promise<void> {
  serveRenderer(join(import.meta.dirname, '../renderer'));
  hardenSession(session.defaultSession, rendererOrigin, allowedOrigins);
  allowScreenCapture(session.defaultSession, rendererOrigin);
  const identity = await DeviceIdentity.load(join(app.getPath('userData'), 'device-seed.json'));
  registerIpc(identity, rendererOrigin);
  createMainWindow();
}

function createMainWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    show: false,
    title: 'PartyCast',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.once('ready-to-show', () => window.show());
  // Rejects with ERR_ABORTED if the user quits while loading; nothing to report then.
  window.loadURL(rendererUrl).catch((error: unknown) => {
    if (!window.isDestroyed()) {
      console.error('Failed to load the renderer', error);
    }
  });
}

function focusMainWindow(): void {
  const [window] = BrowserWindow.getAllWindows();
  if (window?.isMinimized()) {
    window.restore();
  }
  window?.focus();
}

function fail(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  dialog.showErrorBox('PartyCast could not start', detail);
  app.exit(1);
}
