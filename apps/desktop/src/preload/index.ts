import type { ClientStatus } from '@partycast/protocol';
import { contextBridge, ipcRenderer } from 'electron';

import {
  type DesktopApi,
  type IdentityStatus,
  IpcChannel,
  isClientStatus,
  isShareAbandoned,
  type ShareAbandoned,
  testHooksAllowed,
} from '../shared/api';
import {
  APP_AUDIO_PORT_MESSAGE,
  type AppAudioOpened,
  type AppAudioStatus,
  isAppAudioStatus,
} from '../shared/app-audio';
import {
  isNotificationTarget,
  type NotificationSettings,
  type NotificationTarget,
} from '../shared/notifications';
import type { Settings } from '../shared/settings';
import { isTrayCommand, type TrayCommand, type UpdateStatus } from '../shared/updates';
import { linking } from './linking';
import { recovery } from './recovery';
import { recoveryPhrase } from './recovery-phrase';

const invoke = <T>(channel: string, ...args: unknown[]) =>
  ipcRenderer.invoke(channel, ...args) as Promise<T>;

const takeInvitation = () => invoke<string | null>(IpcChannel.invitationTake);

/** Each notification takes the waiting invitation once and hands it to every listener. */
const invitationListeners = new Set<(link: string) => void>();
ipcRenderer.on(IpcChannel.invitationAvailable, () => {
  if (invitationListeners.size === 0) {
    return;
  }
  takeInvitation().then(
    (link) => {
      if (link !== null) {
        for (const listener of invitationListeners) {
          listener(link);
        }
      }
    },
    (error: unknown) => console.error('Could not take the invitation', error),
  );
});

/** Each presence change, passed on only if it is a status the protocol knows. */
const presenceListeners = new Set<(status: ClientStatus) => void>();
ipcRenderer.on(IpcChannel.presenceChanged, (_event, status: unknown) => {
  if (isClientStatus(status)) {
    for (const listener of presenceListeners) {
      listener(status);
    }
  }
});

/** Each clicked notification, passed on only if it names a message. */
const openListeners = new Set<(target: NotificationTarget) => void>();
ipcRenderer.on(IpcChannel.notificationOpen, (_event, target: unknown) => {
  if (isNotificationTarget(target)) {
    for (const listener of openListeners) {
      listener(target);
    }
  }
});

/** Each wake from sleep. */
const resumeListeners = new Set<() => void>();
ipcRenderer.on(IpcChannel.appResumed, () => {
  for (const listener of resumeListeners) {
    listener();
  }
});

/** The settings after each change; the main process validated them. */
const settingsListeners = new Set<(settings: Settings) => void>();
ipcRenderer.on(IpcChannel.settingsChanged, (_event, settings: Settings) => {
  for (const listener of settingsListeners) {
    listener(settings);
  }
});

/** Each tray command, passed on only if it is one the tray sends. */
const trayListeners = new Set<(command: TrayCommand) => void>();
ipcRenderer.on(IpcChannel.appTrayCommand, (_event, command: unknown) => {
  if (isTrayCommand(command)) {
    for (const listener of trayListeners) {
      listener(command);
    }
  }
});

/** Before the app quits: every listener leaves voice, then the main process hears so. */
const quitListeners = new Set<() => Promise<void>>();
ipcRenderer.on(IpcChannel.appBeforeQuit, () => {
  Promise.allSettled([...quitListeners].map((listener) => listener())).then(
    () => invoke<void>(IpcChannel.appVoiceLeft),
    (error: unknown) => console.error('Could not get ready to quit', error),
  );
});

/** The update status after each change; the main process made it. */
const updateListeners = new Set<(status: UpdateStatus) => void>();
ipcRenderer.on(IpcChannel.updatesChanged, (_event, status: UpdateStatus) => {
  for (const listener of updateListeners) {
    listener(status);
  }
});

/** Each share the main process called off, passed on only with a reason it sends. */
const abandonedListeners = new Set<(reason: ShareAbandoned) => void>();
ipcRenderer.on(IpcChannel.captureAbandoned, (_event, reason: unknown) => {
  if (isShareAbandoned(reason)) {
    for (const listener of abandonedListeners) {
      listener(reason);
    }
  }
});

/** Each status of an application's sound, passed on only if it is one the main process sends. */
const appAudioListeners = new Set<(status: AppAudioStatus) => void>();
ipcRenderer.on(IpcChannel.appAudioStatus, (_event, status: unknown) => {
  if (isAppAudioStatus(status)) {
    for (const listener of appAudioListeners) {
      listener(status);
    }
  }
});

// The port an application's sound arrives on goes to the page, which hands it to its
// AudioWorklet; the context bridge cannot carry ports (ADR 0027).
/** The page's window, which this script's Node.js typings leave out. */
const page = globalThis as unknown as {
  postMessage(message: unknown, targetOrigin: string, transfer: readonly unknown[]): void;
  readonly location: { readonly origin: string };
};
ipcRenderer.on(APP_AUDIO_PORT_MESSAGE, (event) => {
  const [port] = event.ports;
  if (port) {
    page.postMessage(APP_AUDIO_PORT_MESSAGE, page.location.origin, [port]);
  }
});

/** Adds `listener` to `listeners`, returning how to remove it. */
function listen<T>(listeners: Set<T>, listener: T): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Listeners for a main-to-renderer event that carries nothing. */
function signal(channel: string) {
  const listeners = new Set<() => void>();
  ipcRenderer.on(channel, () => {
    for (const listener of listeners) {
      listener();
    }
  });
  return (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
}

const api: DesktopApi = {
  app: {
    setLocale: (locale) => invoke<void>(IpcChannel.appSetLocale, locale),
    openExternal: (url) => invoke<boolean>(IpcChannel.appOpenExternal, url),
    onResume: (listener) => {
      resumeListeners.add(listener);
      return () => resumeListeners.delete(listener);
    },
    openLogs: () => invoke<boolean>(IpcChannel.appOpenLogs),
    reportMedia: (activity) => invoke<void>(IpcChannel.appReportMedia, activity),
    onTrayCommand: (listener) => listen(trayListeners, listener),
    onBeforeQuit: (listener) => listen(quitListeners, listener),
    testHooks: () => invoke<unknown>(IpcChannel.appTestHooks).then(testHooksAllowed),
  },
  updates: {
    status: () => invoke<UpdateStatus>(IpcChannel.updatesStatus),
    check: () => invoke<UpdateStatus>(IpcChannel.updatesCheck),
    update: () => invoke<void>(IpcChannel.updatesUpdate),
    openReleaseNotes: () => invoke<void>(IpcChannel.updatesOpenReleaseNotes),
    onChange: (listener) => listen(updateListeners, listener),
  },
  settings: {
    get: () => invoke<Settings>(IpcChannel.settingsGet),
    change: (change) => invoke<Settings>(IpcChannel.settingsChange, change),
    importLegacy: (preferences) => invoke<Settings>(IpcChannel.settingsImportLegacy, preferences),
    onChange: (listener) => {
      settingsListeners.add(listener);
      return () => settingsListeners.delete(listener);
    },
  },
  profile: {
    setNickname: (nickname) => invoke(IpcChannel.profileSetNickname, nickname),
    pickPicture: () => invoke(IpcChannel.profilePickPicture),
    setPicture: (png) => invoke(IpcChannel.profileSetPicture, png),
    removePicture: () => invoke(IpcChannel.profileRemovePicture),
    picture: (digest) => invoke(IpcChannel.profilePicture, digest),
    confirm: (fields) => invoke(IpcChannel.profileConfirm, fields),
  },
  themes: {
    list: () => invoke(IpcChannel.themesList),
    import: () => invoke(IpcChannel.themesImport),
    export: (theme) => invoke(IpcChannel.themesExport, theme),
    remove: (id) => invoke(IpcChannel.themesRemove, id),
    onChange: signal(IpcChannel.themesChanged),
  },
  fonts: {
    list: () => invoke(IpcChannel.fontsList),
    import: () => invoke(IpcChannel.fontsImport),
    remove: (id) => invoke(IpcChannel.fontsRemove, id),
    onChange: signal(IpcChannel.fontsChanged),
  },
  capture: {
    pick: (options) => invoke(IpcChannel.capturePick, options),
    settled: (result) => invoke(IpcChannel.captureSettled, result),
    cancel: () => invoke<void>(IpcChannel.captureCancel),
    onAbandoned: (listener) => listen(abandonedListeners, listener),
  },
  appAudio: {
    open: () => invoke<AppAudioOpened>(IpcChannel.appAudioOpen),
    close: () => invoke<void>(IpcChannel.appAudioClose),
    onStatus: (listener) => listen(appAudioListeners, listener),
  },
  window: {
    setChrome: (chrome) => invoke<void>(IpcChannel.windowSetChrome, chrome),
  },
  attachments: {
    save: (request) => invoke(IpcChannel.attachmentsSave, request),
  },
  presence: {
    status: () =>
      invoke<unknown>(IpcChannel.presenceStatus).then((status) =>
        isClientStatus(status) ? status : 'online',
      ),
    onChange: (listener) => {
      presenceListeners.add(listener);
      return () => presenceListeners.delete(listener);
    },
  },
  notifications: {
    settings: () => invoke<NotificationSettings>(IpcChannel.notificationsSettings),
    update: (change) => invoke<NotificationSettings>(IpcChannel.notificationsUpdate, change),
    show: (request) => invoke<boolean>(IpcChannel.notificationsShow, request),
    setBadge: (count) => invoke<void>(IpcChannel.notificationsBadge, count),
    onOpen: (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
  },
  identity: {
    status: () => invoke<IdentityStatus>(IpcChannel.identityStatus),
    memberPublicKey: (fingerprint) => invoke<string>(IpcChannel.memberPublicKey, fingerprint),
  },
  devices: {
    list: () => invoke(IpcChannel.devicesList),
    rename: (ref, label) => invoke(IpcChannel.devicesRename, ref, label),
    revoke: (ref) => invoke(IpcChannel.devicesRevoke, ref),
    signOut: () => invoke(IpcChannel.devicesSignOut),
    onChange: signal(IpcChannel.devicesChanged),
    updated: (origin) => invoke<void>(IpcChannel.devicesUpdated, origin),
    revoked: (origin) => invoke<boolean>(IpcChannel.devicesRevoked, origin),
    inbox: (origin) => invoke<void>(IpcChannel.devicesInbox, origin),
    notices: () => invoke(IpcChannel.devicesNotices),
    retryNotice: (ref) => invoke(IpcChannel.devicesRetryNotice, ref),
    dismissNotice: (ref) => invoke(IpcChannel.devicesDismissNotice, ref),
    shareServer: (origin) => invoke(IpcChannel.devicesShareServer, origin),
  },
  linking,
  recovery,
  recoveryPhrase,
  servers: {
    list: () => invoke(IpcChannel.serversList),
    inspect: (link) => invoke(IpcChannel.serversInspect, link),
    join: (link, nickname) => invoke(IpcChannel.serversJoin, link, nickname),
    reach: (address, fingerprint) => invoke(IpcChannel.serversReach, address, fingerprint),
    joinByAddress: (origin, nickname, password) =>
      invoke(IpcChannel.serversJoinByAddress, origin, nickname, password),
    signIn: (origin) => invoke(IpcChannel.serversSignIn, origin),
    probe: (origin) => invoke(IpcChannel.serversProbe, origin),
    forget: (origin) => invoke(IpcChannel.serversForget, origin),
    leave: (origin) => invoke(IpcChannel.serversLeave, origin),
    takeInvitation,
    copyInvitationLink: (origin, link) => invoke(IpcChannel.serversCopyInvitation, origin, link),
    copyWatchLink: (origin, link) => invoke(IpcChannel.serversCopyWatchLink, origin, link),
    onInvitation: (listener) => {
      invitationListeners.add(listener);
      return () => invitationListeners.delete(listener);
    },
  },
};

contextBridge.exposeInMainWorld('partycast', api);
