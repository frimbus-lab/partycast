// A fake release feed for the end-to-end tests, chosen with `PARTYCAST_TEST_UPDATES` in
// unpackaged builds only (setup.ts): no network, and timing the tests control.

import type { UpdaterPort } from './controller';
import type { Timers } from './launch';

export const TEST_SCENARIOS = ['none', 'offline', 'hang', 'available', 'install-fails'] as const;
export type TestScenario = (typeof TEST_SCENARIOS)[number];

/** The version the `available` scenario offers. */
export const FAKE_LATEST = '99.0.0';
/** Time between the fake download's progress steps. */
const STEP_MS = 100;

export function isTestScenario(value: unknown): value is TestScenario {
  return TEST_SCENARIOS.some((scenario) => scenario === value);
}

/**
 * - `none`: up to date;
 * - `offline`: the check fails at once;
 * - `hang`: the check never answers;
 * - `available`: a newer version, downloaded in four steps; installing calls `install`;
 * - `install-fails`: the same, but the install fails and the app runs on.
 */
export function fakeUpdater(scenario: TestScenario, timers: Timers, install: () => void) {
  const port: UpdaterPort = {
    check: () => {
      switch (scenario) {
        case 'none':
          return Promise.resolve(null);
        case 'offline':
          return Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED'));
        case 'hang':
          return new Promise<never>(() => undefined);
        default:
          return Promise.resolve(FAKE_LATEST);
      }
    },
    download: (progress) => steps(timers, progress),
    install: () => {
      if (scenario === 'install-fails') {
        return Promise.reject(new Error('EACCES: the AppImage cannot be replaced'));
      }
      install();
      return Promise.resolve();
    },
  };
  return port;
}

function steps(timers: Timers, progress: (percent: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const step = (percent: number) => {
      progress(percent);
      if (percent >= 100) {
        resolve();
      } else {
        timers.setTimeout(() => step(percent + 25), STEP_MS);
      }
    };
    step(0);
  });
}
