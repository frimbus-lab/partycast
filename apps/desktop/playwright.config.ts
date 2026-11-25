import { defineConfig } from '@playwright/test';

// Tests launch the production build (`pnpm build`) with Electron; no browsers are needed.
// The `server` project needs a running partycast-server: `mise run test:desktop-server`
// starts one (scripts/desktop-server-e2e.sh).
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  projects: [
    { name: 'app', testIgnore: /server\.spec\.ts$/ },
    { name: 'server', testMatch: /server\.spec\.ts$/ },
  ],
});
