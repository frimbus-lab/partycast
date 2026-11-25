import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { RateLimit } from './rate-limit';

describe('RateLimit', () => {
  it('allows the limit within a window, then refuses until the window slides', () => {
    let now = 0;
    const limit = new RateLimit(3, 1_000, () => now);
    expect([limit.take(), limit.take(), limit.take(), limit.take()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    now = 999;
    expect(limit.take()).toBe(false);
    now = 1_000;
    expect([limit.take(), limit.take(), limit.take(), limit.take()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  test.prop([fc.integer({ min: 1, max: 20 }), fc.array(fc.nat(500), { maxLength: 100 })])(
    'never allows more than the limit in any window',
    (max, gaps) => {
      let now = 0;
      const limit = new RateLimit(max, 1_000, () => now);
      const allowed: number[] = [];
      for (const gap of gaps) {
        now += gap;
        if (limit.take()) {
          allowed.push(now);
        }
      }
      for (const time of allowed) {
        expect(
          allowed.filter((other) => other > time - 1_000 && other <= time).length,
        ).toBeLessThanOrEqual(max);
      }
    },
  );
});
