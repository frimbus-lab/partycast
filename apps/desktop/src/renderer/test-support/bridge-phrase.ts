// The fake bridge's `recoveryPhrase` (shared/recovery-phrase.ts): every call a mock, with
// a device that has no phrase and nothing to suggest; `change` and `progress` play the
// main process's events to the listeners.

import { vi } from 'vitest';

import type { PhraseProgress, RecoveryPhraseApi } from '../../shared/recovery-phrase';
import { type FakeGroup, fakeEvent } from './bridge-spies';

export function fakeRecoveryPhrase() {
  type Api = RecoveryPhraseApi;
  const changes = fakeEvent<() => void>();
  const progresses = fakeEvent<(progress: PhraseProgress) => void>();
  const port: FakeGroup<'recoveryPhrase'> = {
    status: vi.fn<Api['status']>(() =>
      Promise.resolve({ kept: false, pendingChange: null, servers: [], nudge: null }),
    ),
    create: vi.fn<Api['create']>(() => Promise.resolve('cancelled')),
    recover: vi.fn<Api['recover']>(() => Promise.resolve('cancelled')),
    check: vi.fn<Api['check']>(() => Promise.resolve('cancelled')),
    remove: vi.fn<Api['remove']>(() => Promise.resolve('nothing')),
    confirmChange: vi.fn<Api['confirmChange']>(() => Promise.resolve('nothing')),
    declineChange: vi.fn<Api['declineChange']>(() => Promise.resolve('nothing')),
    approve: vi.fn<Api['approve']>(() => Promise.resolve('nothing')),
    cancelPending: vi.fn<Api['cancelPending']>(() => Promise.resolve('nothing')),
    dismissNudge: vi.fn<Api['dismissNudge']>(() => Promise.resolve()),
    updated: vi.fn<Api['updated']>(() => Promise.resolve()),
    onChange: changes.on,
    onProgress: progresses.on,
  };
  return { port, change: changes.emit, progress: progresses.emit };
}
