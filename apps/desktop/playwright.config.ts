import { defineConfig } from '@playwright/test';

// Tests launch the production build (`pnpm build`) with Electron; no browsers are needed.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
});
