import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['@partycast/testing/vitest-setup'],
    // The property tests derive keys, sign and seal in every generated case: pure CPU
    // work that takes a second or two alone, and over five on a busy machine with coverage.
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/test-support/**'],
      reporter: ['text', 'html'],
      thresholds: { lines: 99, branches: 98, functions: 99, statements: 99 },
    },
  },
});
