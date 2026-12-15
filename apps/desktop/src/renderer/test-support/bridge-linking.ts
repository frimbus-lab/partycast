// The fake bridge's `linking` (shared/device-linking.ts): no pairing has run, starting or
// joining one is for the test to stub, and `change` and `deliver` play the main process's
// state changes and opened pairing links to the listeners.

import { vi } from 'vitest';

import type { DeviceLinkingApi, LinkingState } from '../../shared/device-linking';
import { type FakeGroup, fakeEvent } from './bridge-spies';

const unused = () => Promise.reject(new Error('not stubbed'));

export function fakeLinking() {
  type Api = DeviceLinkingApi;
  const states = fakeEvent<(state: LinkingState) => void>();
  const links = fakeEvent<(link: string) => void>();
  const port: FakeGroup<'linking'> = {
    start: vi.fn<Api['start']>(unused),
    join: vi.fn<Api['join']>(unused),
    cancel: vi.fn<Api['cancel']>(() => Promise.resolve()),
    state: vi.fn<Api['state']>(() => Promise.resolve(null)),
    onChange: states.on,
    retry: vi.fn<Api['retry']>(unused),
    takeLink: vi.fn<Api['takeLink']>(() => Promise.resolve(null)),
    onLink: links.on,
  };
  return { port, change: states.emit, deliver: links.emit };
}
