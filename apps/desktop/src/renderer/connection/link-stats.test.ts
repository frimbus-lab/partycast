import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { LinkStats, recent, STATS_WINDOW_MS, summarize } from './link-stats';

describe('LinkStats', () => {
  it('counts reconnections after the first connection and keeps the last minute', () => {
    const stats = new LinkStats();
    let changes = 0;
    stats.subscribe(() => {
      changes += 1;
    });
    stats.connected(1_000);
    stats.record(40, 1_000);
    stats.disconnected();
    stats.disconnected();
    stats.connected(5_000);
    stats.record(60, 1_000 + STATS_WINDOW_MS + 1);
    expect(stats.getSnapshot()).toEqual({
      connectedAt: 5_000,
      reconnects: 1,
      samples: [{ at: 1_000 + STATS_WINDOW_MS + 1, ms: 60 }],
    });
    expect(changes).toBe(5);
  });
});

describe('summarize', () => {
  it('gives the latest, the mean and the mean change between round trips', () => {
    const samples = [10, 30, 20].map((ms, index) => ({ at: index, ms }));
    expect(summarize(samples)).toEqual({ current: 20, average: 20, jitter: 15 });
    expect(summarize([])).toEqual({ current: undefined, average: undefined, jitter: undefined });
    expect(summarize([{ at: 0, ms: 5 }]).jitter).toBeUndefined();
  });

  test.prop([fc.array(fc.nat(10_000), { minLength: 1 })])(
    'keeps the average between the fastest and slowest round trip',
    (values) => {
      const { average = Number.NaN } = summarize(values.map((ms, at) => ({ at, ms })));
      expect(average).toBeGreaterThanOrEqual(Math.min(...values));
      expect(average).toBeLessThanOrEqual(Math.max(...values));
    },
  );

  it('drops round trips older than the window', () => {
    const now = 100_000;
    const samples = [
      { at: now - STATS_WINDOW_MS, ms: 1 },
      { at: now - 1, ms: 2 },
    ];
    expect(recent(samples, now)).toEqual([{ at: now - 1, ms: 2 }]);
  });
});
