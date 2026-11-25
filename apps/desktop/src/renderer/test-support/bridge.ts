// A test double of the preload bridge, `window.partycast`: every call is a spy that tests
// override per case. Unstubbed calls reject, so a test notices a call it did not expect.

import { vi } from 'vitest';

import type { DesktopApi } from '../../shared/api';

type Servers = DesktopApi['servers'];

export interface FakeBridge extends DesktopApi {
  readonly app: { setLocale: ReturnType<typeof vi.fn<DesktopApi['app']['setLocale']>> };
  readonly identity: {
    [K in keyof DesktopApi['identity']]: ReturnType<typeof vi.fn<DesktopApi['identity'][K]>>;
  };
  readonly servers: { [K in keyof Servers]: ReturnType<typeof vi.fn<Servers[K]>> };
  /** Delivers an invitation to the `onInvitation` listeners, as the preload does. */
  deliver(link: string): void;
}

const unused = () => Promise.reject(new Error('not stubbed'));

export function fakeBridge(): FakeBridge {
  const listeners = new Set<(link: string) => void>();
  return {
    app: { setLocale: vi.fn<DesktopApi['app']['setLocale']>(() => Promise.resolve()) },
    identity: {
      status: vi.fn<DesktopApi['identity']['status']>(() => Promise.resolve({ protection: 'os' })),
      memberPublicKey: vi.fn<DesktopApi['identity']['memberPublicKey']>(unused),
    },
    servers: {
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
    deliver: (link) => {
      for (const listener of listeners) {
        listener(link);
      }
    },
  };
}
