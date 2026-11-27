import { fc, test } from '@fast-check/vitest';
import { expect } from 'vitest';

import { BACKOFF_BASE_MS, BACKOFF_CAP_MS, BACKOFF_FLOOR_MS, backoffDelay } from './backoff';

const random = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true });

test.prop([fc.nat(100), random])(
  'waits anywhere up to a doubling, capped ceiling, above a small floor',
  (attempt, r) => {
    const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt);
    const delay = backoffDelay(attempt, r);
    expect(delay).toBeGreaterThanOrEqual(BACKOFF_FLOOR_MS);
    expect(delay).toBeLessThanOrEqual(ceiling);
  },
);

test.prop([fc.nat(100), random])(
  'never waits less for a later attempt at the same jitter',
  (attempt, r) => {
    expect(backoffDelay(attempt + 1, r)).toBeGreaterThanOrEqual(backoffDelay(attempt, r));
  },
);

test.prop([fc.integer({ min: 5, max: 100 })])(
  'spreads clients over the whole window',
  (attempt) => {
    expect(backoffDelay(attempt, 0)).toBe(BACKOFF_FLOOR_MS);
    expect(backoffDelay(attempt, 0.999_999)).toBe(BACKOFF_CAP_MS);
  },
);
