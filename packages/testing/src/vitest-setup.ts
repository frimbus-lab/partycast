// Vitest setup shared by every package with property tests or factories.
//
// `FC_SEED=<n>` replays a failing property run with the seed it reported, and fixes
// the seeds of `build` and `buildList`. Under Stryker, which identifies tests by name
// (and @fast-check/vitest puts the seed in the name), a fixed seed keeps names stable.
// Every test runs in UTC, whatever the machine's time zone.

import { fc } from '@fast-check/vitest';
import { beforeEach } from 'vitest';

import { baseSeed, configuredSeed, resetSeeds } from './seed';

// Dates are shown in the machine's time zone, so a test that reads one would pass on CI's
// runners, which keep UTC, and fail on a contributor's machine a few hours away from it.
process.env.TZ = 'UTC';

if (configuredSeed !== undefined) {
  fc.configureGlobal({ seed: configuredSeed });
}

beforeEach(({ onTestFailed }) => {
  resetSeeds();
  onTestFailed(() => {
    console.error(
      `Test data from build() used seeds from ${baseSeed}; replay with FC_SEED=${baseSeed}`,
    );
  });
});
