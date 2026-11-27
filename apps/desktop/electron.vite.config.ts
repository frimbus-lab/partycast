import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const entries = (dir: string, names: readonly string[], extension: string) =>
  Object.fromEntries(names.map((name) => [name, resolve(dir, `${name}${extension}`)]));

// Everything is bundled, so the packaged app ships no node_modules.
export default defineConfig({
  main: {
    build: { externalizeDeps: false },
  },
  preload: {
    // Sandboxed preload scripts must be CommonJS.
    build: {
      externalizeDeps: false,
      // The app's bridge, and the share picker's (main/capture.ts).
      rollupOptions: {
        input: entries('src/preload', ['index', 'picker'], '.ts'),
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react()],
    // The app, and the share picker window (main/capture.ts).
    build: {
      minify: true,
      rollupOptions: { input: entries('src/renderer', ['index', 'picker'], '.html') },
    },
    // The highlighting worker (markdown/highlight-worker.ts) is an ES module.
    worker: { format: 'es' },
  },
});
