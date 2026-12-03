// A test double of the preload bridge, `window.partycast`: every call is a spy that tests
// override per case. Unstubbed calls reject, so a test notices a call it did not expect.

import type { ClientStatus } from '@partycast/protocol';
import { vi } from 'vitest';
import type { DesktopApi } from '../../shared/api';
import type { LinkedDevice } from '../../shared/linked-devices';
import {
  applyChange,
  emptySettings,
  type NotificationSettings,
  type NotificationTarget,
} from '../../shared/notifications';
import { DEFAULT_SETTINGS, type ProfileField, type Settings } from '../../shared/settings';
import { BASE_THEMES, BUILT_IN_FILES } from '../../shared/themes/builtin-files';
import { resolveTheme, type ThemeInput } from '../../shared/themes/resolve';
import type { ThemeSummary } from '../../shared/themes/theme';
import type { TrayCommand, UpdateStatus } from '../../shared/updates';
import { type FakeRecoveryPhrase, fakeRecoveryPhrase } from './bridge-phrase';
import { FakeCapture } from './capture';
import { HEALTHY_PROBE } from './network';
import { fakeBackground, fakeUpdates } from './updates';

type Servers = DesktopApi['servers'];
type App = DesktopApi['app'];
type Presence = DesktopApi['presence'];
type Notifications = DesktopApi['notifications'];
type SettingsPort = DesktopApi['settings'];
type WindowPort = DesktopApi['window'];
type ThemesPort = DesktopApi['themes'];
type ProfilePort = DesktopApi['profile'];
type FontsPort = DesktopApi['fonts'];
type UpdatesPort = DesktopApi['updates'];
type DevicesPort = DesktopApi['devices'];
type LinkingPort = DesktopApi['linking'];
type RecoveryPort = DesktopApi['recovery'];

/** The built-in themes, resolved as the main process resolves them (it validates them too). */
export const BUILT_IN_SUMMARIES: readonly ThemeSummary[] = Object.values(BUILT_IN_FILES).map(
  (file) => {
    const input = file as ThemeInput;
    return { theme: resolveTheme(input, BASE_THEMES[input.scheme]).theme, builtIn: true };
  },
);

export interface FakeBridge extends DesktopApi {
  readonly app: { [K in keyof App]: ReturnType<typeof vi.fn<App[K]>> };
  readonly presence: { [K in keyof Presence]: ReturnType<typeof vi.fn<Presence[K]>> };
  readonly notifications: {
    [K in keyof Notifications]: ReturnType<typeof vi.fn<Notifications[K]>>;
  };
  readonly identity: {
    [K in keyof DesktopApi['identity']]: ReturnType<typeof vi.fn<DesktopApi['identity'][K]>>;
  };
  readonly servers: { [K in keyof Servers]: ReturnType<typeof vi.fn<Servers[K]>> };
  readonly devices: { [K in keyof DevicesPort]: ReturnType<typeof vi.fn<DevicesPort[K]>> };
  /** Tells the `devices.onChange` listeners the list may have changed, as the preload does. */
  changeDevices(): void;
  readonly linking: { [K in keyof LinkingPort]: ReturnType<typeof vi.fn<LinkingPort[K]>> };
  readonly recovery: { [K in keyof RecoveryPort]: ReturnType<typeof vi.fn<RecoveryPort[K]>> };
  /** Delivers a recovery link's handle to the `recovery.onLink` listeners. */
  deliverRecovery(handle: string): void;
  readonly recoveryPhrase: FakeRecoveryPhrase;
  readonly settings: { [K in keyof SettingsPort]: ReturnType<typeof vi.fn<SettingsPort[K]>> };
  readonly window: { [K in keyof WindowPort]: ReturnType<typeof vi.fn<WindowPort[K]>> };
  readonly capture: FakeCapture;
  readonly appAudio: {
    [K in keyof DesktopApi['appAudio']]: ReturnType<typeof vi.fn<DesktopApi['appAudio'][K]>>;
  };
  readonly themes: { [K in keyof ThemesPort]: ReturnType<typeof vi.fn<ThemesPort[K]>> };
  readonly profile: { [K in keyof ProfilePort]: ReturnType<typeof vi.fn<ProfilePort[K]>> };
  readonly fonts: { [K in keyof FontsPort]: ReturnType<typeof vi.fn<FontsPort[K]>> };
  readonly updates: { [K in keyof UpdatesPort]: ReturnType<typeof vi.fn<UpdatesPort[K]>> };
  readonly attachments: {
    save: ReturnType<typeof vi.fn<DesktopApi['attachments']['save']>>;
  };
  /** Reports a new update status to the `updates.onChange` listeners. */
  changeUpdates(status: UpdateStatus): void;
  /** Plays a Mute or Deafen chosen in the tray. */
  sendTrayCommand(command: TrayCommand): void;
  /** Plays the app quitting; resolves once every `onBeforeQuit` listener settled. */
  beforeQuit(): Promise<unknown>;
  /** Delivers an invitation to the `onInvitation` listeners, as the preload does. */
  deliver(link: string): void;
  /** Reports a presence change to the `presence.onChange` listeners, as the preload does. */
  changePresence(status: ClientStatus): void;
  /** Reports a clicked notification to the `notifications.onOpen` listeners. */
  clickNotification(target: NotificationTarget): void;
  /** Reports a wake from sleep to the `app.onResume` listeners. */
  resume(): void;
  /** Reports settings changed elsewhere to the `settings.onChange` listeners. */
  changeSettings(settings: Settings): void;
}

const unused = () => Promise.reject(new Error('not stubbed'));

export function fakeBridge(): FakeBridge {
  const presence = fakePresence();
  const servers = fakeServers();
  const devices = fakeDevices();
  const notifications = fakeNotifications();
  const resumeListeners = new Set<() => void>();
  const settings = fakeSettings();
  const updates = fakeUpdates();
  const background = fakeBackground();
  const recovery = fakeRecovery();
  return {
    recovery: recovery.port,
    deliverRecovery: recovery.deliver,
    recoveryPhrase: fakeRecoveryPhrase(),
    updates: updates.port,
    changeUpdates: updates.change,
    sendTrayCommand: background.sendTrayCommand,
    beforeQuit: background.beforeQuit,
    app: {
      ...background.port,
      setLocale: vi.fn<App['setLocale']>(() => Promise.resolve()),
      openExternal: vi.fn<App['openExternal']>(() => Promise.resolve(true)),
      onResume: vi.fn<App['onResume']>((listener) => {
        resumeListeners.add(listener);
        return () => resumeListeners.delete(listener);
      }),
      openLogs: vi.fn<App['openLogs']>(() => Promise.resolve(true)),
    },
    settings: settings.port,
    window: { setChrome: vi.fn<WindowPort['setChrome']>(() => Promise.resolve()) },
    attachments: {
      save: vi.fn<DesktopApi['attachments']['save']>(() =>
        Promise.resolve({ ok: true, value: null }),
      ),
    },
    profile: fakeProfile(settings),
    capture: fakeCapture(),
    appAudio: {
      open: vi.fn<DesktopApi['appAudio']['open']>(() =>
        Promise.resolve({ ok: false, reason: 'notChosen' }),
      ),
      close: vi.fn<DesktopApi['appAudio']['close']>(() => Promise.resolve()),
      onStatus: vi.fn<DesktopApi['appAudio']['onStatus']>(() => () => undefined),
    },
    themes: {
      list: vi.fn<ThemesPort['list']>(() => Promise.resolve(BUILT_IN_SUMMARIES)),
      import: vi.fn<ThemesPort['import']>(() => Promise.resolve({ ok: false, cancelled: true })),
      export: vi.fn<ThemesPort['export']>(() => Promise.resolve(true)),
      remove: vi.fn<ThemesPort['remove']>(() => Promise.resolve(true)),
      onChange: vi.fn<ThemesPort['onChange']>(() => () => undefined),
    },
    fonts: {
      list: vi.fn<FontsPort['list']>(() => Promise.resolve([])),
      import: vi.fn<FontsPort['import']>(() =>
        Promise.resolve({ ok: false, problem: 'cancelled' }),
      ),
      remove: vi.fn<FontsPort['remove']>(() => Promise.resolve(true)),
      onChange: vi.fn<FontsPort['onChange']>(() => () => undefined),
    },
    changeSettings: settings.change,
    presence: presence.port,
    notifications: notifications.port,
    identity: {
      status: vi.fn<DesktopApi['identity']['status']>(() => Promise.resolve({ protection: 'os' })),
      memberPublicKey: vi.fn<DesktopApi['identity']['memberPublicKey']>(unused),
    },
    servers: servers.port,
    deliver: servers.deliver,
    devices: devices.port,
    changeDevices: devices.change,
    linking: {
      start: vi.fn<LinkingPort['start']>(unused),
      join: vi.fn<LinkingPort['join']>(unused),
      cancel: vi.fn<LinkingPort['cancel']>(() => Promise.resolve()),
      state: vi.fn<LinkingPort['state']>(() => Promise.resolve(null)),
      onChange: vi.fn<LinkingPort['onChange']>(() => () => undefined),
      retry: vi.fn<LinkingPort['retry']>(unused),
      takeLink: vi.fn<LinkingPort['takeLink']>(() => Promise.resolve(null)),
      onLink: vi.fn<LinkingPort['onLink']>(() => () => undefined),
    },
    changePresence: presence.change,
    clickNotification: notifications.click,
    resume: () => {
      for (const listener of resumeListeners) {
        listener();
      }
    },
  };
}

/** The settings port: changes stored and reported as the main process would. */
/**
 * The settings port as the main process answers it: a change is validated, stored, and
 * then both answered and broadcast to every window, the broadcast arriving on its own;
 * the default picture is the main process's to set, so a change keeps the stored one.
 */
function fakeSettings() {
  let settings: Settings = DEFAULT_SETTINGS;
  const listeners = new Set<(settings: Settings) => void>();
  const change = (next: Settings) => {
    settings = next;
    const broadcast = settings;
    queueMicrotask(() => {
      for (const listener of listeners) {
        listener(broadcast);
      }
    });
  };
  return {
    port: {
      get: vi.fn<SettingsPort['get']>(() => Promise.resolve(settings)),
      change: vi.fn<SettingsPort['change']>((update) => {
        const { nickname, picture, unconfirmed } = settings.profile;
        const profile = update.profile && { ...update.profile, nickname, picture, unconfirmed };
        change({ ...settings, ...update, ...(profile ? { profile } : {}) });
        return Promise.resolve(settings);
      }),
      importLegacy: vi.fn<SettingsPort['importLegacy']>(() => Promise.resolve(settings)),
      onChange: vi.fn<SettingsPort['onChange']>((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
    },
    change,
    current: () => settings,
  };
}

/**
 * The default profile as the main process keeps it: a kept picture is any PNG, its digest
 * a fixed one, as a test needs; setting a field confirms it.
 */
function fakeProfile(settings: ReturnType<typeof fakeSettings>) {
  let picture: Uint8Array | null = null;
  const set = (fields: Partial<Settings['profile']>, confirmed: readonly ProfileField[]) => {
    const current = settings.current().profile;
    const unconfirmed = current.unconfirmed.filter((field) => !confirmed.includes(field));
    settings.change({ ...settings.current(), profile: { ...current, ...fields, unconfirmed } });
    return Promise.resolve(settings.current());
  };
  const setPicture = (png: Uint8Array | null) => {
    picture = png;
    return set({ picture: png ? 'd'.repeat(64) : null }, ['picture']);
  };
  return {
    setNickname: vi.fn<ProfilePort['setNickname']>((nickname) => set({ nickname }, ['nickname'])),
    confirm: vi.fn<ProfilePort['confirm']>((fields) => set({}, fields)),
    pickPicture: vi.fn<ProfilePort['pickPicture']>(() =>
      Promise.resolve({ ok: false, problem: 'cancelled' }),
    ),
    setPicture: vi.fn<ProfilePort['setPicture']>((png) => setPicture(png)),
    removePicture: vi.fn<ProfilePort['removePicture']>(() => setPicture(null)),
    picture: vi.fn<ProfilePort['picture']>((digest) => {
      const current = settings.current().profile.picture;
      return Promise.resolve(digest === undefined || digest === current ? picture : null);
    }),
  };
}

/** The notifications port: stored settings applied as the main process would. */
function fakeNotifications() {
  let settings: NotificationSettings = emptySettings;
  const listeners = new Set<(target: NotificationTarget) => void>();
  return {
    port: {
      settings: vi.fn<Notifications['settings']>(() => Promise.resolve(settings)),
      update: vi.fn<Notifications['update']>((change) => {
        settings = applyChange(settings, change);
        return Promise.resolve(settings);
      }),
      show: vi.fn<Notifications['show']>(() => Promise.resolve(true)),
      setBadge: vi.fn<Notifications['setBadge']>(() => Promise.resolve()),
      onOpen: vi.fn<Notifications['onOpen']>((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
    },
    click: (target: NotificationTarget) => {
      for (const listener of listeners) {
        listener(target);
      }
    },
  };
}

/** The servers port, with no server joined; `deliver` plays an opened invitation. */
function fakeServers() {
  const listeners = new Set<(link: string) => void>();
  return {
    port: {
      list: vi.fn<Servers['list']>(() => Promise.resolve([])),
      inspect: vi.fn<Servers['inspect']>(unused),
      join: vi.fn<Servers['join']>(unused),
      reach: vi.fn<Servers['reach']>(unused),
      joinByAddress: vi.fn<Servers['joinByAddress']>(unused),
      signIn: vi.fn<Servers['signIn']>(() => new Promise(() => {})),
      probe: vi.fn<Servers['probe']>(() => Promise.resolve({ ok: true, value: HEALTHY_PROBE })),
      forget: vi.fn<Servers['forget']>(unused),
      leave: vi.fn<Servers['leave']>(unused),
      takeInvitation: vi.fn<Servers['takeInvitation']>(() => Promise.resolve(null)),
      copyInvitationLink: vi.fn<Servers['copyInvitationLink']>(unused),
      onInvitation: vi.fn<Servers['onInvitation']>((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
    },
    deliver: (link: string) => {
      for (const listener of listeners) {
        listener(link);
      }
    },
  };
}

const THIS_DEVICE: LinkedDevice = {
  ref: 'this-device',
  current: true,
  known: true,
  label: null,
  linkedAt: null,
  linkedBy: null,
  lastActiveAt: null,
  servers: [],
};

/**
 * The devices port: this device alone, on no server; acting on a device is declined, as
 * if the person said no, until a test stubs another answer.
 */
function fakeDevices() {
  const listeners = new Set<() => void>();
  const declined = () => Promise.resolve({ outcome: 'declined' } as const);
  return {
    port: {
      list: vi.fn<DevicesPort['list']>(() => Promise.resolve({ devices: [THIS_DEVICE] })),
      rename: vi.fn<DevicesPort['rename']>(declined),
      revoke: vi.fn<DevicesPort['revoke']>(declined),
      signOut: vi.fn<DevicesPort['signOut']>(declined),
      onChange: vi.fn<DevicesPort['onChange']>((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
      updated: vi.fn<DevicesPort['updated']>(() => Promise.resolve()),
      revoked: vi.fn<DevicesPort['revoked']>(() => Promise.resolve(true)),
      inbox: vi.fn<DevicesPort['inbox']>(() => Promise.resolve()),
      notices: vi.fn<DevicesPort['notices']>(() => Promise.resolve([])),
      retryNotice: vi.fn<DevicesPort['retryNotice']>(() => Promise.resolve('invalid')),
      dismissNotice: vi.fn<DevicesPort['dismissNotice']>(() => Promise.resolve(false)),
      shareServer: vi.fn<DevicesPort['shareServer']>(() => Promise.resolve('nothing')),
    },
    change: () => {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

/** The presence port: `online` until a test reports a change. */
function fakePresence() {
  const listeners = new Set<(status: ClientStatus) => void>();
  return {
    port: {
      status: vi.fn<Presence['status']>(() => Promise.resolve('online')),
      onChange: vi.fn<Presence['onChange']>((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }),
    },
    change: (status: ClientStatus) => {
      for (const listener of listeners) {
        listener(status);
      }
    },
  };
}

/** The picker, answering each pick with the screen and no sound. */
function fakeCapture(): FakeCapture {
  const capture = new FakeCapture();
  capture.pick.mockResolvedValue({ ok: true, audio: 'none', quality: 'standard' });
  return capture;
}

/** Recovery: nothing waiting, no link opened, every redemption to be stubbed by the test. */
function fakeRecovery() {
  const listeners = new Set<(handle: string) => void>();
  const port = {
    open: vi.fn<RecoveryPort['open']>(() => Promise.resolve(null)),
    take: vi.fn<RecoveryPort['take']>(() => Promise.resolve(null)),
    onLink: vi.fn<RecoveryPort['onLink']>((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    inspect: vi.fn<RecoveryPort['inspect']>(unused),
    redeem: vi.fn<RecoveryPort['redeem']>(unused),
    discard: vi.fn<RecoveryPort['discard']>(() => Promise.resolve()),
    copyLink: vi.fn<RecoveryPort['copyLink']>(() => Promise.resolve({ ok: true, value: null })),
  };
  const deliver = (handle: string) => {
    for (const listener of listeners) {
      listener(handle);
    }
  };
  return { port, deliver };
}
