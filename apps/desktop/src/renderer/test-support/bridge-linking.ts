// The fake bridge's `linking` (shared/device-linking.ts): no pairing has run, starting or
// joining one is for the test to stub, and `change` and `deliver` play the main process's
// state changes and opened pairing links to the listeners.

import { vi } from 'vitest';

import type { DeviceLinkingApi, LinkingState } from '../../shared/device-linking';

export type FakeLinking = {
  [K in keyof DeviceLinkingApi]: ReturnType<typeof vi.fn<DeviceLinkingApi[K]>>;
};

const unused = () => Promise.reject(new Error('not stubbed'));

export function fakeLinking() {
  type Api = DeviceLinkingApi;
  const states = new Set<(state: LinkingState) => void>();
  const links = new Set<(link: string) => void>();
  const port: FakeLinking = {
    start: vi.fn<Api['start']>(unused),
    join: vi.fn<Api['join']>(unused),
    cancel: vi.fn<Api['cancel']>(() => Promise.resolve()),
    state: vi.fn<Api['state']>(() => Promise.resolve(null)),
    onChange: vi.fn<Api['onChange']>((listener) => {
      states.add(listener);
      return () => states.delete(listener);
    }),
    retry: vi.fn<Api['retry']>(unused),
    takeLink: vi.fn<Api['takeLink']>(() => Promise.resolve(null)),
    onLink: vi.fn<Api['onLink']>((listener) => {
      links.add(listener);
      return () => links.delete(listener);
    }),
  };
  return {
    port,
    change: (state: LinkingState) => {
      for (const listener of states) {
        listener(state);
      }
    },
    deliver: (link: string) => {
      for (const listener of links) {
        listener(link);
      }
    },
  };
}
