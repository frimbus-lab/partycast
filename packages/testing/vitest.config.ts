import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/vitest-setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/vitest-setup.ts', 'src/test-support/**'],
      reporter: ['text', 'html'],
      thresholds: { lines: 99, branches: 99, functions: 99, statements: 99 },
    },
  },
});
