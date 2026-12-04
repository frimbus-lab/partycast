// The fake bridge's `recoveryPhrase` (shared/recovery-phrase.ts): every call a mock, with
// a device that has no phrase and nothing to suggest; `change` and `progress` play the
// main process's events to the listeners.

import { vi } from 'vitest';

import type { PhraseProgress, RecoveryPhraseApi } from '../../shared/recovery-phrase';

export type FakeRecoveryPhrase = {
  [K in keyof RecoveryPhraseApi]: ReturnType<typeof vi.fn<RecoveryPhraseApi[K]>>;
};

export function fakeRecoveryPhrase() {
  type Api = RecoveryPhraseApi;
  const changes = new Set<() => void>();
  const progresses = new Set<(progress: PhraseProgress) => void>();
  const port: FakeRecoveryPhrase = {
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
    onChange: vi.fn<Api['onChange']>((listener) => {
      changes.add(listener);
      return () => changes.delete(listener);
    }),
    onProgress: vi.fn<Api['onProgress']>((listener) => {
      progresses.add(listener);
      return () => progresses.delete(listener);
    }),
  };
  return {
    port,
    change: () => {
      for (const listener of changes) {
        listener();
      }
    },
    progress: (progress: PhraseProgress) => {
      for (const listener of progresses) {
        listener(progress);
      }
    },
  };
}
