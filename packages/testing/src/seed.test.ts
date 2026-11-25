import { describe, expect, it } from 'vitest';

import { seedFromEnv } from './seed';

describe('seedFromEnv', () => {
  it('reads FC_SEED, which wins over the Stryker default', () => {
    expect(seedFromEnv({ FC_SEED: '42' })).toBe(42);
    expect(seedFromEnv({ FC_SEED: '-7', STRYKER_MUTATOR_WORKER: '1' })).toBe(-7);
  });

  it('fixes the seed under Stryker and leaves it random otherwise', () => {
    expect(seedFromEnv({ STRYKER_MUTATOR_WORKER: '0' })).toBe(0);
    expect(seedFromEnv({})).toBeUndefined();
    expect(seedFromEnv({ FC_SEED: '' })).toBeUndefined();
  });

  it.each(['abc', '1.5', '1e20'])('refuses FC_SEED=%s', (text) => {
    expect(() => seedFromEnv({ FC_SEED: text })).toThrow(
      new RangeError(`FC_SEED must be an integer, not "${text}"`),
    );
  });
});
