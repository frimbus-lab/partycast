import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  powerMonitor,
  session,
  shell,
  type WebContents,
} from 'electron';

import { IpcChannel } from '../shared/api';
import { type Locale, systemLocale } from '../shared/locale';
import type { WindowChrome } from '../shared/window-chrome';
import { MediaActivityStore } from './activity';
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
import { appIconPath, MainWindow } from './main-window';
import { setBadge, systemNotifications } from './notifications/electron';
import { openNotifications } from './notifications/setup';
import { APP_ORIGIN, originOf } from './policy';
import { onSystemResume, systemIdleSource } from './power';
import { profileHandlers, tidyPictures } from './profile/handlers';
import { pictureFiles } from './profile/pictures';
import { QuitCoordinator } from './quit';
import { hardenSession, hardenWebContents, registerAppScheme, serveRenderer } from './security';
import { NetworkAllowlist } from './servers/allowlist';
import { serverHandlers } from './servers/handlers';
import { carriesAppLink } from './servers/invitation';
import { InvitationInbox } from './servers/invitation-inbox';
import { openServers } from './servers/setup';
import { openSettings } from './settings/setup';
import type { SettingsStore } from './settings/store';
import { startTray } from './tray/setup';
import type { AppTray } from './tray/tray';
import { startUpdates, type Updates } from './updates/setup';
import { applyChrome, menuTemplate } from './window-chrome';

/** A logoff that has not ended the app by now was called off. */
const SESSION_END_GRACE_MS = 30_000;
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
// A link opened while the window is hidden in the tray shows it.
const inbox = new InvitationInbox(() => {
  showMainWindow();
  mainWindow()?.webContents.send(IpcChannel.invitationAvailable);
});
const activity = new MediaActivityStore();
/** Answers the main window's "left voice" before a quit; set while one is awaited. */
let voiceLeft: (() => void) | undefined;
const quit = new QuitCoordinator({ leaveVoice, timers: { setTimeout, clearTimeout } });
let main: MainWindow | undefined;
let tray: AppTray | undefined;
let updates: Updates | undefined;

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
  // A link, even a malformed one, is not an open: its own handler shows the window
  // (`receiveAppLinks`), and it never restarts to update.
  app.on('second-instance', (_event, argv) =>
    carriesAppLink(argv) ? showMainWindow() : openApp(),
  );
  // macOS: clicking the dock icon brings back the window closed into the menu bar.
  app.on('activate', openApp);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) =>
    quit.beforeQuit(
      () => event.preventDefault(),
      () => app.quit(),
    ),
  );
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
    tray?.refresh();
  };
  const profile = app.getPath('userData');
  const appearance = await startAppearance(profile);
  const settings = await startSettings(profile);
  const services = await startServices(profile, () => locale, settings, appearance);
  updates = await startUpdates(updateOptions(profile, settings, appearance, () => locale));
  const background = { updates: updates.handlers, activity, voiceLeft: () => voiceLeft?.() };
  registerIpc({ ...services, ...background, setLocale }, rendererOrigin);
  forwardSystemResume();
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(process.platform, !app.isPackaged)));
  if ((await updates.launch()) === 'installing') {
    return;
  }
  tray = await startTray({
    locale: () => locale,
    activity,
    updates: updates.controller,
    automatic: () => settings.get().updates.automatic,
    show: openApp,
    send: (command) => mainWindow()?.webContents.send(IpcChannel.appTrayCommand, command),
  });
  openMainWindow(appearance.chrome(settings.get().appearance), settings, updates);
  quitAtShutdown();
}

/** Linux and macOS: the system waits while the app leaves voice and quits. */
function quitAtShutdown(): void {
  // Electron passes an event that delays shutdown on Linux; its types leave it out.
  const delay = (event?: { preventDefault(): void }) => {
    event?.preventDefault();
    app.quit();
  };
  powerMonitor.on('shutdown', delay as () => void);
}

/** Everything the window's IPC reaches but the updates and the tray. */
async function startServices(
  profile: string,
  locale: () => Locale,
  settings: SettingsStore,
  appearance: Appearance,
) {
  const capture = startCapture(locale, settings, appearance);
  secureRenderer(appearance.fontFile, capture.gate);
  const { identity, servers } = await startServers(profile, locale);
  const idle = startIdleMonitor();
  const notifications = await startNotifications(profile, {
    locale,
    serverName: (origin) => servers.list().find((server) => server.origin === origin)?.name,
  });
  const links = externalLinks(locale);
  const presence = () => idle.status;
  const window = windowServices(profile, settings, appearance.handlers);
  return { identity, servers, links, presence, notifications, ...window, capture: capture.picker };
}

/** The updater, with its launch window in the app's look and language. */
function updateOptions(
  profile: string,
  settings: SettingsStore,
  appearance: Appearance,
  locale: () => Locale,
) {
  return {
    profile,
    automatic: () => settings.get().updates.automatic,
    busy: activity.busy,
    beforeInstall: () => quit.prepare(),
    installFailed: () => quit.resume(),
    window: {
      url: new URL('updater.html', rendererUrl).href,
      trustedOrigin: rendererOrigin,
      ...(process.platform === 'linux' ? { iconPath: appIconPath() } : {}),
      look: () => {
        const chosen = settings.get().appearance;
        return { locale: locale(), theme: appearance.theme(chosen), appearance: chosen };
      },
    },
  };
}

/**
 * Opens the main window, where closing hides it into the tray while the person wants
 * that and a tray can bring it back (tray/host.ts), and the launch window gives way.
 */
function openMainWindow(chrome: WindowChrome, settings: SettingsStore, launched: Updates) {
  main = new MainWindow({
    rendererUrl,
    closeContext: () => ({
      quitting: quit.quitting,
      closeToTray: settings.get().window.closeToTray,
      trayAvailable: tray !== undefined,
    }),
    quit: () => app.quit(),
  });
  const window = main.create(chrome);
  // Windows does not wait for a quit at shutdown; leaving voice is the best that can be done.
  window.on('session-end', () => {
    void quit.prepare();
    // Another app may call the logoff off; then this one runs on as before.
    setTimeout(() => quit.resume(), SESSION_END_GRACE_MS);
  });
  window.webContents.on('render-process-gone', () => activity.reset());
  launched.opened();
}

/** Asks the main window to leave voice; resolves when it says it has. */
function leaveVoice(): Promise<void> {
  const window = mainWindow();
  if (!window || window.webContents.isLoading() || window.webContents.isCrashed()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    voiceLeft = () => {
      voiceLeft = undefined;
      resolve();
    };
    window.webContents.send(IpcChannel.appBeforeQuit);
  });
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
    quality: {
      last: () => settings.get().voice.shareQuality,
      remember: (shareQuality) => {
        settings
          .changeWith(({ voice }) => ({ voice: { ...voice, shareQuality } }))
          .catch((error: unknown) => console.error('Could not keep the stream quality', error));
      },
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
      showMainWindow();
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

function mainWindow(): BrowserWindow | undefined {
  return main?.get();
}

/**
 * Opening the app: a second launch, the tray or the dock. From the tray, with a release
 * downloaded and automatic updates on, it restarts into it, unless a call is on or work
 * is unsent (ADR 0014); otherwise the window shows.
 */
function openApp(): void {
  const window = main?.get();
  if (!(window && updates)) {
    showMainWindow();
    return;
  }
  updates.installOnOpen(!window.isVisible()).then(
    (installing) => installing || showMainWindow(),
    (error: unknown) => {
      console.error('Could not install the update on opening', error);
      showMainWindow();
    },
  );
}

/** Shows the main window; before it exists, the launch window that holds its place. */
function showMainWindow(): void {
  if (main) {
    main.show();
  } else {
    updates?.focus();
  }
}

function fail(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  dialog.showErrorBox('PartyCast could not start', detail);
  app.exit(1);
}
