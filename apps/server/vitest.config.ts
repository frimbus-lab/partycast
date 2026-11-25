import { defineConfig } from 'vitest/config';

// The landing page's script (web/landing.js) runs under jsdom against the real page
// template; the Rust tests cover the server side of the page.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['web/**/*.test.ts'],
    setupFiles: ['@partycast/testing/vitest-setup'],
    coverage: {
      provider: 'v8',
      include: ['web/**/*.js'],
      reporter: ['text', 'html'],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
});
