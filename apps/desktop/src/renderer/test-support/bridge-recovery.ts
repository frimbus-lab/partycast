// The fake bridge's `recovery` (recovery links): nothing waiting, no link opened, and every
// redemption to be stubbed by the test.

import { vi } from 'vitest';

import type { DesktopApi } from '../../shared/api';
import { type FakeGroup, fakeEvent } from './bridge-spies';

type RecoveryPort = DesktopApi['recovery'];

const unused = () => Promise.reject(new Error('not stubbed'));

/** Recovery: nothing waiting, no link opened, every redemption to be stubbed by the test. */
export function fakeRecovery() {
  const links = fakeEvent<(handle: string) => void>();
  const port: FakeGroup<'recovery'> = {
    open: vi.fn<RecoveryPort['open']>(() => Promise.resolve(null)),
    take: vi.fn<RecoveryPort['take']>(() => Promise.resolve(null)),
    onLink: links.on,
    inspect: vi.fn<RecoveryPort['inspect']>(unused),
    redeem: vi.fn<RecoveryPort['redeem']>(unused),
    discard: vi.fn<RecoveryPort['discard']>(() => Promise.resolve()),
    copyLink: vi.fn<RecoveryPort['copyLink']>(() => Promise.resolve({ ok: true, value: null })),
  };
  return { port, deliver: links.emit };
}
