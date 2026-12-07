import { defineConfig, devices } from '@playwright/test';

// The built page, served by a release partycast-server that embeds it: `mise run test:watch`
// starts one and sets WATCH_E2E_ORIGIN (scripts/watch-e2e.sh). The tests answer the token
// endpoint themselves and replace the LiveKit chunk with a double (e2e/fake-stream.js), in
// Chromium, Firefox and WebKit. The `visual` project compares screenshots with the baselines
// in e2e/__screenshots__ (Chromium on Linux). The `livekit` project plays a real LiveKit
// room: `mise run test:watch-livekit` starts LiveKit too (scripts/watch-livekit-e2e.sh).
const origin = process.env.WATCH_E2E_ORIGIN ?? 'http://localhost:8480';

/** The specs every browser runs: all but the screenshots and the real room. */
const BROWSERS_IGNORE = /(visual|livekit)\.spec\.ts$/;

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  // No retries, in CI either: a test that fails only sometimes fails the job, to be fixed.
  retries: 0,
  reporter: [[process.env.CI ? 'github' : 'list']],
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled', caret: 'hide' },
  },
  use: { baseURL: origin },
  projects: [
    { name: 'chromium', testIgnore: BROWSERS_IGNORE, use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', testIgnore: BROWSERS_IGNORE, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', testIgnore: BROWSERS_IGNORE, use: { ...devices['Desktop Safari'] } },
    {
      name: 'visual',
      testMatch: /visual\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'livekit',
      testMatch: /livekit\.spec\.ts$/,
      timeout: 90_000,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
