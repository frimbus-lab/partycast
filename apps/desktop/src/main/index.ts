import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  session,
  shell,
  type WebContents,
} from 'electron';

import { IpcChannel } from '../shared/api';
import { type Locale, systemLocale } from '../shared/locale';
import type { WindowChrome } from '../shared/window-chrome';
import type { AppearanceHandlers } from './appearance';
import { type Appearance, pickOpenFile, startAppearance } from './appearance-electron';
import { readBounded } from './bounded-file';
import { startScreenCapture } from './capture';
import type { CaptureGate } from './capture/gate';
import { receiveAppLinks } from './deep-links';
import { confirmLink, nativeConfirmations } from './dialogs';
import { DeviceIdentity } from './identity';
import { IdleMonitor } from './idle';
import { registerIpc } from './ipc';
import { OpenThrottle } from './links';
import { MAIN_LOG, teeToLog } from './log-file';
import { setBadge, systemNotifications } from './notifications/electron';
import { openNotifications } from './notifications/setup';
import { APP_ORIGIN, originOf } from './policy';
import { onSystemResume, systemIdleSource } from './power';
import { profileHandlers, tidyPictures } from './profile/handlers';
import { pictureFiles } from './profile/pictures';
import { hardenSession, hardenWebContents, registerAppScheme, serveRenderer } from './security';
import { NetworkAllowlist } from './servers/allowlist';
import { serverHandlers } from './servers/handlers';
import { InvitationInbox } from './servers/invitation-inbox';
import { openServers } from './servers/setup';
import { openSettings } from './settings/setup';
import type { SettingsStore } from './settings/store';
import { applyChrome, frameOptions, menuTemplate } from './window-chrome';

/** The main log starts over past this size (log-file.ts). */
const MAX_LOG_BYTES = 1024 * 1024;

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
// Inside the profile on Windows and Linux, so each profile keeps its own logs.
app.setAppLogsPath();
teeToLog(console, {
  file: join(app.getPath('logs'), MAIN_LOG),
  maxBytes: MAX_LOG_BYTES,
  now: () => new Date(),
});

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

/**
 * What the window's own controls use: the settings, logs and chrome, the appearance, and
 * the default profile picture, picked with the system dialog and kept in `profile`.
 */
function windowServices(profile: string, settings: SettingsStore, appearance: AppearanceHandlers) {
  const files = pictureFiles(profile);
  tidyPictures({ files, settings }).catch((error: unknown) => {
    console.warn('Could not tidy the profile pictures', error);
  });
  const pickFile = () => pickOpenFile('picture');
  const pictures = profileHandlers({ files, settings, pickFile, readFile: readBounded });
  return { settings, openLogs, setChrome, appearance, profile: pictures };
}

async function start(): Promise<void> {
  // Native dialogs follow the system until the renderer reports its language.
  let locale: Locale = systemLocale(app.getPreferredSystemLanguages());
  const setLocale = (value: Locale) => {
    locale = value;
  };
  const profile = app.getPath('userData');
  const appearance = await startAppearance(profile);
  const settings = await startSettings(profile);
  const capture = startCapture(() => locale, settings, appearance);
  secureRenderer(appearance.fontFile, capture.gate);
  const { identity, servers } = await startServers(profile, () => locale);
  const idle = startIdleMonitor();
  const notifications = await startNotifications(profile, {
    locale: () => locale,
    serverName: (origin) => servers.list().find((server) => server.origin === origin)?.name,
  });
  const links = externalLinks(() => locale);
  const presence = () => idle.status;
  const window = windowServices(profile, settings, appearance.handlers);
  const media = { capture: capture.picker };
  registerIpc(
    { identity, servers, setLocale, links, presence, notifications, ...window, ...media },
    rendererOrigin,
  );
  forwardSystemResume();
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(process.platform, !app.isPackaged)));
  createMainWindow(appearance.chrome(settings.get().appearance));
}

/** Screen sharing through the main process's picker, in the app's language and look. */
function startCapture(locale: () => Locale, settings: SettingsStore, appearance: Appearance) {
  return startScreenCapture({
    session: session.defaultSession,
    trustedOrigin: rendererOrigin,
    pickerUrl: new URL('picker.html', rendererUrl).href,
    parent: mainWindow,
    look: () => {
      const chosen = settings.get().appearance;
      return { locale: locale(), theme: appearance.theme(chosen), appearance: chosen };
    },
  });
}

/** Serves the renderer and the custom fonts, under the security policy of ADR 0008. */
function secureRenderer(fontFile: (id: string) => string | undefined, capture: CaptureGate): void {
  serveRenderer(join(import.meta.dirname, '../renderer'), { file: fontFile, rendererOrigin });
  hardenSession(session.defaultSession, rendererOrigin, allowlist, capture);
}

/** The device identity, and the servers it has joined, with their IPC handlers. */
async function startServers(profile: string, locale: () => Locale) {
  const identity = await DeviceIdentity.load(join(profile, 'device-seed.json'));
  const servers = await openServers({
    profile,
    sign: identity.signAuth.bind(identity),
    allowlist,
    confirm: nativeConfirmations(locale),
    openedByUser: (link) => inbox.wasOpened(link),
  });
  return { identity, servers: serverHandlers(servers, inbox, clipboard) };
}

/** This device's settings; every window hears each change. */
async function startSettings(profile: string): Promise<SettingsStore> {
  const settings = await openSettings(profile);
  settings.subscribe((value) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(IpcChannel.settingsChanged, value);
    }
  });
  return settings;
}

/** Opens the logs folder in the file manager, creating it if nothing was logged yet. */
async function openLogs(): Promise<boolean> {
  const folder = app.getPath('logs');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  return (await shell.openPath(folder)) === '';
}

function setChrome(sender: WebContents, chrome: WindowChrome): void {
  const window = BrowserWindow.fromWebContents(sender);
  if (window && !window.isDestroyed()) {
    applyChrome(window, process.platform, chrome);
  }
}

/** Connections may have died during sleep; the renderer checks them at once on wake. */
function forwardSystemResume(): void {
  onSystemResume(() => mainWindow()?.webContents.send(IpcChannel.appResumed));
}

/** The system browser, the question before some links, and the throttle. */
function externalLinks(locale: () => Locale) {
  return {
    confirm: (url: URL) => confirmLink(locale(), url),
    open: (url: string) => shell.openExternal(url),
    throttle: new OpenThrottle(() => Date.now()),
  };
}

/** Notifications from the renderer's requests; a click opens their message in the app. */
async function startNotifications(
  profile: string,
  options: { locale: () => Locale; serverName: (origin: string) => string | undefined },
) {
  const { handlers, center } = await openNotifications({
    ...options,
    profile,
    ...systemNotifications(),
    badge: setBadge,
    timers: { setTimeout, clearTimeout },
    open: (target) => {
      focusMainWindow();
      mainWindow()?.webContents.send(IpcChannel.notificationOpen, target);
    },
  });
  app.on('will-quit', () => center.stop());
  return handlers;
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

/** Linux takes the window icon from the window; Windows and macOS from the executable. */
function windowIcon(): { icon?: string } {
  if (process.platform !== 'linux') {
    return {};
  }
  const packaged = join(process.resourcesPath, 'icon.png');
  return { icon: app.isPackaged ? packaged : join(import.meta.dirname, '../../build/icon.png') };
}

function createMainWindow(chrome: WindowChrome): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 560,
    show: false,
    title: 'PartyCast',
    ...frameOptions(process.platform, chrome),
    ...windowIcon(),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Its shortcuts still work (window-chrome.ts).
  window.setMenuBarVisibility(false);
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
