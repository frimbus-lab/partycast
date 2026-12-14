import { resolve } from 'node:path';

import { defineConfig } from 'vite';

import { thirdPartyNotices } from './scripts/notices.ts';

// The server embeds dist/ (apps/server/build.rs) and serves it under /watch: index.html,
// third-party-notices.txt and assets/, whose names carry a content hash, since the server
// lets browsers cache them for a year. Nothing in it points anywhere but this origin: no
// source maps, no fonts or images from elsewhere.
export default defineConfig({
  base: '/watch/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: 'assets',
    sourcemap: false,
    // Every asset is a file: the Content Security Policy allows no inline script or style.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    // livekit-client is most of the page, in a chunk of its own that loads before the guest
    // presses "Watch".
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name].[hash].js',
        chunkFileNames: 'assets/[name].[hash].js',
        assetFileNames: 'assets/[name].[hash][extname]',
      },
    },
  },
  plugins: [
    thirdPartyNotices(resolve('dist/third-party-notices.txt'), resolve('../desktop/licenses')),
  ],
});
