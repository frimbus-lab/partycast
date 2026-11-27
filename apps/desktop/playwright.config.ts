import { defineConfig } from '@playwright/test';

// Tests launch the production build (`pnpm build`) with Electron; no browsers are needed.
// The `server` project needs a running partycast-server: `mise run test:desktop-server`
// starts one (scripts/desktop-server-e2e.sh). The `voice` project needs LiveKit too:
// `mise run test:desktop-voice` starts both (scripts/desktop-voice-e2e.sh). The `visual` project compares screenshots
// with the baselines in e2e/__screenshots__ (Linux only; CONTRIBUTING.md says how to update them).
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
  expect: {
    // Tolerates antialiasing noise between machines; a layout or colour change is far larger.
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled', caret: 'hide' },
  },
  projects: [
    { name: 'app', testIgnore: /(server|visual|livekit)\.spec\.ts$/ },
    { name: 'visual', testMatch: /visual\.spec\.ts$/, timeout: 120_000 },
    { name: 'server', testMatch: /server\.spec\.ts$/ },
    { name: 'voice', testMatch: /livekit\.spec\.ts$/, timeout: 120_000 },
  ],
});
