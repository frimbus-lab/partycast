// A test double of the preload bridge, `window.partycast`: every call is a spy that tests
// override per case. Unstubbed calls reject, so a test notices a call it did not expect.

import type { ClientStatus } from '@partycast/protocol';
import { vi } from 'vitest';
import type { DesktopApi } from '../../shared/api';

type Servers = DesktopApi['servers'];
type App = DesktopApi['app'];
type Presence = DesktopApi['presence'];

export interface FakeBridge extends DesktopApi {
  readonly app: { [K in keyof App]: ReturnType<typeof vi.fn<App[K]>> };
  readonly presence: { [K in keyof Presence]: ReturnType<typeof vi.fn<Presence[K]>> };
  readonly identity: {
    [K in keyof DesktopApi['identity']]: ReturnType<typeof vi.fn<DesktopApi['identity'][K]>>;
  };
  readonly servers: { [K in keyof Servers]: ReturnType<typeof vi.fn<Servers[K]>> };
  /** Delivers an invitation to the `onInvitation` listeners, as the preload does. */
  deliver(link: string): void;
  /** Reports a presence change to the `presence.onChange` listeners, as the preload does. */
  changePresence(status: ClientStatus): void;
}

const unused = () => Promise.reject(new Error('not stubbed'));

export function fakeBridge(): FakeBridge {
  const presence = fakePresence();
  const servers = fakeServers();
  return {
    app: {
      setLocale: vi.fn<App['setLocale']>(() => Promise.resolve()),
      openExternal: vi.fn<App['openExternal']>(() => Promise.resolve(true)),
    },
    presence: presence.port,
    identity: {
      status: vi.fn<DesktopApi['identity']['status']>(() => Promise.resolve({ protection: 'os' })),
      memberPublicKey: vi.fn<DesktopApi['identity']['memberPublicKey']>(unused),
    },
    servers: servers.port,
    deliver: servers.deliver,
    changePresence: presence.change,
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
      forget: vi.fn<Servers['forget']>(unused),
      takeInvitation: vi.fn<Servers['takeInvitation']>(() => Promise.resolve(null)),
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
