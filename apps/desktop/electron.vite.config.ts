import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const entries = (dir: string, names: readonly string[], extension: string) =>
  Object.fromEntries(names.map((name) => [name, resolve(dir, `${name}${extension}`)]));

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

// Everything is bundled, so the packaged app ships no node_modules.
export default defineConfig({
  main: {
    build: { externalizeDeps: false },
    // The app's version, also where Electron cannot tell it: unpackaged builds report
    // Electron's own version from `app.getVersion()`.
    define: { __PARTYCAST_VERSION__: JSON.stringify(version) },
  },
  preload: {
    // Sandboxed preload scripts must be CommonJS.
    build: {
      externalizeDeps: false,
      // The app's bridge, the share picker's (main/capture.ts) and the updater window's.
      rollupOptions: {
        input: entries('src/preload', ['index', 'picker', 'updater'], '.ts'),
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react()],
    // The app, the share picker window (main/capture.ts) and the updater window.
    build: {
      minify: true,
      rollupOptions: { input: entries('src/renderer', ['index', 'picker', 'updater'], '.html') },
    },
    // The highlighting worker (markdown/highlight-worker.ts) is an ES module.
    worker: { format: 'es' },
  },
});
