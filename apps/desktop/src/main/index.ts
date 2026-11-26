import { join, resolve } from 'node:path';

import { app, BrowserWindow, dialog, session, shell } from 'electron';

import { IpcChannel } from '../shared/api';
import { type Locale, systemLocale } from '../shared/locale';
import { allowScreenCapture } from './capture';
import { receiveAppLinks } from './deep-links';
import { confirmLink, nativeConfirmations } from './dialogs';
import { DeviceIdentity } from './identity';
import { IdleMonitor } from './idle';
import { registerIpc } from './ipc';
import { OpenThrottle } from './links';
import { APP_ORIGIN, originOf } from './policy';
import { systemIdleSource } from './power';
import { hardenSession, hardenWebContents, registerAppScheme, serveRenderer } from './security';
import { NetworkAllowlist } from './servers/allowlist';
import { serverHandlers } from './servers/handlers';
import { InvitationInbox } from './servers/invitation-inbox';
import { openServers } from './servers/setup';

/** Set by `electron-vite dev`; packaged builds always load the bundled renderer. */
const devServerUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const rendererUrl = devServerUrl ?? `${APP_ORIGIN}/index.html`;
const rendererOrigin = originOf(rendererUrl);
// The dev server also needs its hot-reload WebSocket. Joined servers are added at start.
const allowlist = new NetworkAllowlist(
  devServerUrl ? [rendererOrigin, rendererOrigin.replace(/^http/, 'ws')] : [rendererOrigin],
);
const inbox = new InvitationInbox(() =>
  mainWindow()?.webContents.send(IpcChannel.invitationAvailable),
);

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
  receiveAppLinks(inbox, Boolean(userDataDir));
  app.on('second-instance', focusMainWindow);
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start).catch(fail);
}

async function start(): Promise<void> {
  // Native dialogs follow the system until the renderer reports its language.
  let locale: Locale = systemLocale(app.getPreferredSystemLanguages());
  serveRenderer(join(import.meta.dirname, '../renderer'));
  hardenSession(session.defaultSession, rendererOrigin, allowlist);
  allowScreenCapture(session.defaultSession, rendererOrigin);
  const profile = app.getPath('userData');
  const identity = await DeviceIdentity.load(join(profile, 'device-seed.json'));
  const sign = identity.signAuth.bind(identity);
  const servers = await openServers({
    profile,
    sign,
    allowlist,
    confirm: nativeConfirmations(() => locale),
    openedByUser: (link) => inbox.wasOpened(link),
  });
  const setLocale = (value: Locale) => {
    locale = value;
  };
  const links = {
    confirm: (url: URL) => confirmLink(locale, url),
    open: (url: string) => shell.openExternal(url),
    throttle: new OpenThrottle(() => Date.now()),
  };
  const idle = startIdleMonitor();
  const handlers = serverHandlers(servers, inbox);
  const services = { identity, servers: handlers, setLocale, links, presence: () => idle.status };
  registerIpc(services, rendererOrigin);
  createMainWindow();
}

/** Tells the renderer whenever the person goes idle or comes back. */
function startIdleMonitor(): IdleMonitor {
  const idle = new IdleMonitor(systemIdleSource(), { setTimeout, clearTimeout }, (status) =>
    mainWindow()?.webContents.send(IpcChannel.presenceChanged, status),
  );
  idle.start();
  app.on('will-quit', () => idle.stop());
  return idle;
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

function mainWindow(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows()[0];
}

function focusMainWindow(): void {
  const window = mainWindow();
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
