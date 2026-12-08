// A test double of the preload bridge, `window.partycast`: every call is a spy that tests
// override per case. Unstubbed calls reject, so a test notices a call it did not expect.

import type { ClientStatus } from '@partycast/protocol';
import { vi } from 'vitest';
import type { DesktopApi } from '../../shared/api';
import type { LinkingState } from '../../shared/device-linking';
import type { LinkedDevice } from '../../shared/linked-devices';
import {
  applyChange,
  emptySettings,
  type NotificationSettings,
  type NotificationTarget,
} from '../../shared/notifications';
import type { PhraseProgress } from '../../shared/recovery-phrase';
import { DEFAULT_SETTINGS, type ProfileField, type Settings } from '../../shared/settings';
import { BASE_THEMES, BUILT_IN_FILES } from '../../shared/themes/builtin-files';
import { resolveTheme, type ThemeInput } from '../../shared/themes/resolve';
import type { ThemeSummary } from '../../shared/themes/theme';
import type { TrayCommand, UpdateStatus } from '../../shared/updates';
import { fakeLinking } from './bridge-linking';
import { fakeRecoveryPhrase } from './bridge-phrase';
import { fakeRecovery } from './bridge-recovery';
import { type FakeGroup, fakeEvent } from './bridge-spies';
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
type DevicesPort = DesktopApi['devices'];

/** The built-in themes, resolved as the main process resolves them (it validates them too). */
export const BUILT_IN_SUMMARIES: readonly ThemeSummary[] = Object.values(BUILT_IN_FILES).map(
  (file) => {
    const input = file as ThemeInput;
    return { theme: resolveTheme(input, BASE_THEMES[input.scheme]).theme, builtIn: true };
  },
);

/** Every group of the bridge's contract (shared/api.ts), each member a spy. */
type FakeGroups = { readonly [Name in keyof DesktopApi]: FakeGroup<Name> };

export interface FakeBridge extends FakeGroups {
  readonly capture: FakeCapture;
  /** Tells the `devices.onChange` listeners the list may have changed, as the preload does. */
  changeDevices(): void;
  /** Reports a pairing's new state to the `linking.onChange` listeners. */
  changeLinking(state: LinkingState): void;
  /** Delivers an opened pairing link to the `linking.onLink` listeners. */
  deliverPairingLink(link: string): void;
  /** Delivers a recovery link's handle to the `recovery.onLink` listeners. */
  deliverRecovery(handle: string): void;
  /** Tells the `recoveryPhrase.onChange` listeners the status may have changed. */
  changePhrase(): void;
  /** Reports the secure window's progress to the `recoveryPhrase.onProgress` listeners. */
  progressPhrase(progress: PhraseProgress): void;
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
  const resumes = fakeEvent<() => void>();
  const settings = fakeSettings();
  const updates = fakeUpdates();
  const background = fakeBackground();
  const recovery = fakeRecovery();
  const phrase = fakeRecoveryPhrase();
  const linking = fakeLinking();
  return {
    recovery: recovery.port,
    deliverRecovery: recovery.deliver,
    recoveryPhrase: phrase.port,
    changePhrase: phrase.change,
    progressPhrase: phrase.progress,
    linking: linking.port,
    changeLinking: linking.change,
    deliverPairingLink: linking.deliver,
    updates: updates.port,
    changeUpdates: updates.change,
    sendTrayCommand: background.sendTrayCommand,
    beforeQuit: background.beforeQuit,
    app: {
      ...background.port,
      setLocale: vi.fn<App['setLocale']>(() => Promise.resolve()),
      openExternal: vi.fn<App['openExternal']>(() => Promise.resolve(true)),
      onResume: resumes.on,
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
    },
    servers: servers.port,
    deliver: servers.deliver,
    devices: devices.port,
    changeDevices: devices.change,
    changePresence: presence.change,
    clickNotification: notifications.click,
    resume: resumes.emit,
  };
}

/**
 * The settings port as the main process answers it: a change is validated, stored, and
 * then both answered and sent to the window as an event, which arrives on its own;
 * the default picture is the main process's to set, so a change keeps the stored one.
 */
function fakeSettings() {
  let settings: Settings = DEFAULT_SETTINGS;
  const changes = fakeEvent<(settings: Settings) => void>();
  const change = (next: Settings) => {
    settings = next;
    const broadcast = settings;
    queueMicrotask(() => changes.emit(broadcast));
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
      onChange: changes.on,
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
  const opens = fakeEvent<(target: NotificationTarget) => void>();
  return {
    port: {
      settings: vi.fn<Notifications['settings']>(() => Promise.resolve(settings)),
      update: vi.fn<Notifications['update']>((change) => {
        settings = applyChange(settings, change);
        return Promise.resolve(settings);
      }),
      show: vi.fn<Notifications['show']>(() => Promise.resolve(true)),
      setBadge: vi.fn<Notifications['setBadge']>(() => Promise.resolve()),
      onOpen: opens.on,
    },
    click: opens.emit,
  };
}

/** The servers port, with no server joined; `deliver` plays an opened invitation. */
function fakeServers() {
  const invitations = fakeEvent<(link: string) => void>();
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
      copyWatchLink: vi.fn<Servers['copyWatchLink']>(unused),
      onInvitation: invitations.on,
    },
    deliver: invitations.emit,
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
  const changes = fakeEvent<() => void>();
  const declined = () => Promise.resolve({ outcome: 'declined' } as const);
  return {
    port: {
      list: vi.fn<DevicesPort['list']>(() => Promise.resolve({ devices: [THIS_DEVICE] })),
      rename: vi.fn<DevicesPort['rename']>(declined),
      revoke: vi.fn<DevicesPort['revoke']>(declined),
      signOut: vi.fn<DevicesPort['signOut']>(declined),
      onChange: changes.on,
      updated: vi.fn<DevicesPort['updated']>(() => Promise.resolve()),
      revoked: vi.fn<DevicesPort['revoked']>(() => Promise.resolve(true)),
      inbox: vi.fn<DevicesPort['inbox']>(() => Promise.resolve()),
      notices: vi.fn<DevicesPort['notices']>(() => Promise.resolve([])),
      retryNotice: vi.fn<DevicesPort['retryNotice']>(() => Promise.resolve('invalid')),
      dismissNotice: vi.fn<DevicesPort['dismissNotice']>(() => Promise.resolve(false)),
      shareServer: vi.fn<DevicesPort['shareServer']>(() => Promise.resolve('nothing')),
    },
    change: changes.emit,
  };
}

/** The presence port: `online` until a test reports a change. */
function fakePresence() {
  const changes = fakeEvent<(status: ClientStatus) => void>();
  return {
    port: {
      status: vi.fn<Presence['status']>(() => Promise.resolve('online')),
      onChange: changes.on,
    },
    change: changes.emit,
  };
}

/** The picker, answering each pick with the screen and no sound. */
function fakeCapture(): FakeCapture {
  const capture = new FakeCapture();
  capture.pick.mockResolvedValue({ ok: true, audio: 'none', quality: 'standard' });
  return capture;
}
