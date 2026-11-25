// @ts-check
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  // Seeds depend on the environment, which Stryker fixes; tests cover them instead.
  mutate: [
    'src/**/*.ts',
    '!src/**/*.test.ts',
    '!src/test-support/**',
    '!src/vitest-setup.ts',
    '!src/seed.ts',
  ],
  coverageAnalysis: 'perTest',
  reporters: ['clear-text', 'progress', 'html'],
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  // A sandbox two levels below the repository root keeps relative paths such as
  // `../../tsconfig.base.json` and `../../../docs` valid without rewriting them.
  tempDirName: '../../.stryker-tmp',
  // TypeScript 7 has no JavaScript API for Stryker's tsconfig rewriting, which the
  // sandbox location above makes unnecessary; point it at a file that does not exist.
  tsconfigFile: 'tsconfig.stryker-skip.json',
  // The weekly run fails below `break`, just under the score measured on 2026-11-25 (100%).
  thresholds: { high: 100, low: 99, break: 99 },
};
