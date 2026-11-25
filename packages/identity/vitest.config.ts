import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['@partycast/testing/vitest-setup'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/test-support/**'],
      reporter: ['text', 'html'],
      thresholds: { lines: 99, branches: 98, functions: 99, statements: 99 },
    },
  },
});
