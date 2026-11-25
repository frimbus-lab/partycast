import { fc, test } from '@fast-check/vitest';
import { expect } from 'vitest';

import { BACKOFF_BASE_MS, BACKOFF_CAP_MS, backoffDelay } from './backoff';

const random = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true });

test.prop([fc.nat(100), random])(
  'waits between half and all of a doubling, capped ceiling',
  (attempt, r) => {
    const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt);
    const delay = backoffDelay(attempt, r);
    expect(delay).toBeGreaterThanOrEqual(ceiling / 2);
    expect(delay).toBeLessThanOrEqual(ceiling);
  },
);

test.prop([fc.nat(100), random])(
  'never waits less for a later attempt at the same jitter',
  (attempt, r) => {
    expect(backoffDelay(attempt + 1, r)).toBeGreaterThanOrEqual(backoffDelay(attempt, r));
  },
);
