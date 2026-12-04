// The fake bridge's `recovery` (recovery links): nothing waiting, no link opened, and every
// redemption to be stubbed by the test.

import { vi } from 'vitest';

import type { DesktopApi } from '../../shared/api';

export type RecoveryPort = DesktopApi['recovery'];

const unused = () => Promise.reject(new Error('not stubbed'));

/** Recovery: nothing waiting, no link opened, every redemption to be stubbed by the test. */
export function fakeRecovery() {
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
