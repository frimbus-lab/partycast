import { describe, expect, it } from 'vitest';

import { GRACE_MS, NoticeTracker, RECONNECTED_MS } from './notice';
import type { RealtimeStatus } from './realtime-status';

const T = 1_000_000;
const connected: RealtimeStatus = { state: 'connected', since: T, caughtUp: true };
const lost = (
  since: number,
  retryAt?: number,
): Extract<RealtimeStatus, { state: 'reconnecting' }> => ({
  state: 'reconnecting',
  since,
  attempt: 1,
  retryAt,
  problem: 'unreachable',
});

describe('NoticeTracker', () => {
  it('shows nothing for a blip, and no "Reconnected" after it', () => {
    const tracker = new NoticeTracker();
    tracker.read({ status: connected, synced: true }, T);
    const blip = tracker.read({ status: lost(T + 10), synced: true }, T + 10 + GRACE_MS - 1);
    expect(blip).toEqual({
      notice: { kind: 'none' },
      display: 'connected',
      changesAt: T + 10 + GRACE_MS,
    });
    expect(tracker.read({ status: connected, synced: true }, T + 3_000).notice).toEqual({
      kind: 'none',
    });
  });

  it('shows trouble after the grace period, then "Reconnected" for a moment', () => {
    const tracker = new NoticeTracker();
    tracker.read({ status: connected, synced: true }, T);
    const view = tracker.read({ status: lost(T, T + 9_000), synced: true }, T + GRACE_MS);
    expect(view).toEqual({
      notice: { kind: 'trouble', problem: 'unreachable', retryAt: T + 9_000, first: false },
      display: 'reconnecting',
      changesAt: undefined,
    });
    // Back, but the snapshot is still loading: the trouble stays.
    const loading = tracker.read({ status: connected, synced: false }, T + 9_000);
    expect(loading.notice).toMatchObject({ kind: 'trouble', retryAt: undefined });
    const back = tracker.read({ status: connected, synced: true }, T + 9_500);
    expect(back).toEqual({
      notice: { kind: 'reconnected' },
      display: 'connected',
      changesAt: T + 9_500 + RECONNECTED_MS,
    });
    expect(
      tracker.read({ status: connected, synced: true }, T + 9_500 + RECONNECTED_MS).notice,
    ).toEqual({ kind: 'none' });
  });

  it('reads as connecting until the first connection, and says offline', () => {
    const tracker = new NoticeTracker();
    expect(
      tracker.read({ status: { state: 'connecting', since: T }, synced: false }, T).display,
    ).toBe('connecting');
    const offline: RealtimeStatus = { ...lost(T), problem: 'offline' };
    expect(tracker.read({ status: offline, synced: false }, T + GRACE_MS)).toMatchObject({
      notice: { kind: 'trouble', problem: 'offline', first: true },
      display: 'offline',
    });
  });

  it('shows a failure at once, and stopping as nothing', () => {
    const tracker = new NoticeTracker();
    const failure = { reason: 'unauthorized' } as const;
    expect(tracker.read({ status: { state: 'failed', failure }, synced: true }, T)).toEqual({
      notice: { kind: 'stopped', failure },
      display: 'failed',
      changesAt: undefined,
    });
    expect(tracker.read({ status: { state: 'stopped' }, synced: true }, T).notice).toEqual({
      kind: 'none',
    });
  });
});
