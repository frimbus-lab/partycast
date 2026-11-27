// A test double of the preload bridge, `window.partycast`: every call is a spy that tests
// override per case. Unstubbed calls reject, so a test notices a call it did not expect.

import type { ClientStatus } from '@partycast/protocol';
import { vi } from 'vitest';
import type { DesktopApi } from '../../shared/api';
import {
  applyChange,
  emptySettings,
  type NotificationSettings,
  type NotificationTarget,
} from '../../shared/notifications';
import { HEALTHY_PROBE } from './network';

type Servers = DesktopApi['servers'];
type App = DesktopApi['app'];
type Presence = DesktopApi['presence'];
type Notifications = DesktopApi['notifications'];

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
  /** Delivers an invitation to the `onInvitation` listeners, as the preload does. */
  deliver(link: string): void;
  /** Reports a presence change to the `presence.onChange` listeners, as the preload does. */
  changePresence(status: ClientStatus): void;
  /** Reports a clicked notification to the `notifications.onOpen` listeners. */
  clickNotification(target: NotificationTarget): void;
  /** Reports a wake from sleep to the `app.onResume` listeners. */
  resume(): void;
}

const unused = () => Promise.reject(new Error('not stubbed'));

export function fakeBridge(): FakeBridge {
  const presence = fakePresence();
  const servers = fakeServers();
  const notifications = fakeNotifications();
  const resumeListeners = new Set<() => void>();
  return {
    app: {
      setLocale: vi.fn<App['setLocale']>(() => Promise.resolve()),
      openExternal: vi.fn<App['openExternal']>(() => Promise.resolve(true)),
      onResume: vi.fn<App['onResume']>((listener) => {
        resumeListeners.add(listener);
        return () => resumeListeners.delete(listener);
      }),
    },
    presence: presence.port,
    notifications: notifications.port,
    identity: {
      status: vi.fn<DesktopApi['identity']['status']>(() => Promise.resolve({ protection: 'os' })),
      memberPublicKey: vi.fn<DesktopApi['identity']['memberPublicKey']>(unused),
    },
    servers: servers.port,
    deliver: servers.deliver,
    changePresence: presence.change,
    clickNotification: notifications.click,
    resume: () => {
      for (const listener of resumeListeners) {
        listener();
      }
    },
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
      signIn: vi.fn<Servers['signIn']>(() => new Promise(() => {})),
      probe: vi.fn<Servers['probe']>(() => Promise.resolve({ ok: true, value: HEALTHY_PROBE })),
      forget: vi.fn<Servers['forget']>(unused),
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
