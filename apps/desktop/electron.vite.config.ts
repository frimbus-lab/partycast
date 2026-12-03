import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

import { thirdPartyNotices } from './scripts/third-party-notices';

const entries = (dir: string, names: readonly string[], extension: string) =>
  Object.fromEntries(names.map((name) => [name, resolve(dir, `${name}${extension}`)]));

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

// The licenses of the npm packages every build bundles; electron-builder.yml ships them.
const notices = thirdPartyNotices(resolve('out/THIRD_PARTY_NOTICES.txt'), resolve('licenses'));

// Everything is bundled, so the packaged app ships no node_modules.
export default defineConfig({
  main: {
    plugins: [notices()],
    build: { externalizeDeps: false },
    // The app's version, also where Electron cannot tell it: unpackaged builds report
    // Electron's own version from `app.getVersion()`.
    define: { __PARTYCAST_VERSION__: JSON.stringify(version) },
  },
  preload: {
    plugins: [notices()],
    // Sandboxed preload scripts must be CommonJS.
    build: {
      externalizeDeps: false,
      // The app's bridge, the share picker's (main/capture.ts), the updater window's and the
      // recovery phrase's secure window's (main/phrase/secure-window.ts).
      // A sandboxed preload can require only `electron`, so each must be one file: no
      // module may be loaded by two of them at run time, or it becomes a shared chunk
      // that neither can load, and its bridge is missing.
      rollupOptions: {
        input: entries('src/preload', ['index', 'picker', 'updater', 'phrase'], '.ts'),
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react(), notices()],
    // The app, the share picker window (main/capture.ts), the updater window and the
    // recovery phrase's secure window, served from its own origin and session.
    build: {
      minify: true,
      rollupOptions: {
        input: entries('src/renderer', ['index', 'picker', 'updater', 'phrase'], '.html'),
      },
    },
    // The highlighting worker (markdown/highlight-worker.ts) is an ES module.
    worker: { format: 'es', plugins: () => [notices()] },
  },
});
