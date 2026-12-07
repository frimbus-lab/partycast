import { defineConfig } from 'vitest/config';

// Unit tests cover the page's logic over fakes of its token endpoint and its stream, under
// jsdom. The Playwright suite in e2e/ drives the built page in browsers; it covers
// livekit-stream.ts against a real LiveKit, and the browser APIs jsdom lacks.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    setupFiles: ['@partycast/testing/vitest-setup'],
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'scripts/**/*.ts'],
      exclude: [
        // livekit-client and WebRTC: the real-LiveKit browser test drives it.
        'src/livekit-stream.ts',
        // The entry point, which wires the browser's APIs together: the browser tests run it.
        'src/main.ts',
        '**/*.test.ts',
        'src/test-support/**',
      ],
      reporter: ['text', 'html'],
      thresholds: { lines: 100, branches: 95, functions: 100, statements: 100 },
    },
  },
});
