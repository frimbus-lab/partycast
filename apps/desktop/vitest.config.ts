import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Unit tests cover logic that runs without Electron: pure main-process modules under
// Node.js and the renderer under jsdom. The Playwright suite in e2e/ covers the rest.
export default defineConfig({
  plugins: [react()],
  test: {
    setupFiles: ['@partycast/testing/vitest-setup'],
    unstubGlobals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'main',
          environment: 'node',
          include: ['src/main/**/*.test.ts', 'src/shared/**/*.test.ts', 'scripts/**/*.test.ts'],
          // The device and linking property tests derive keys in every generated case:
          // pure CPU work, up to 3.4 s for one property on a busy machine with coverage.
          testTimeout: 15_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['src/renderer/**/*.test.{ts,tsx}'],
          setupFiles: ['./src/renderer/test-setup.ts'],
          // Many tests render the whole app with a channel of 60 messages in jsdom, on a
          // fake clock: pure CPU work, nothing to wait on. That takes about a second alone,
          // and over five on a busy machine with coverage or on the 3-core macOS runner.
          testTimeout: 15_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Modules that import Electron, and entry points, run only in the e2e suite.
      exclude: [
        'src/main/{appearance-electron,capture,deep-links,dialogs,identity,index,ipc,main-window,power,security,sharing,start-servers}.ts',
        // Spawning the capture helper and its channel; the rest of app-audio/ is tested.
        'src/main/app-audio/electron.ts',
        'src/main/notifications/electron.ts',
        // Node.js's WebSocket; devices-linking.server.spec.ts drives it against the real relay.
        'src/main/linking/relay-socket.ts',
        // The save dialog and net.fetch; attachments.server.spec.ts saves a file through it.
        'src/main/attachments/electron.ts',
        'src/main/tray/{setup,tray}.ts',
        'src/main/updates/{setup,window}.ts',
        // The recovery phrase's secure window and its options; phrase.server.spec.ts drives it.
        'src/main/phrase/{secure-window,window-options}.ts',
        'src/main/test-support/**',
        'src/renderer/test-support/**',
        'src/preload/**',
        'src/renderer/{main,picker/main,updater/main,phrase/main}.tsx',
        'src/renderer/markdown/{browser-highlighting,highlight-worker}.ts',
        // WebRTC through livekit-client; the voice end-to-end tests drive it against LiveKit.
        'src/renderer/voice/livekit-{activity,room,shares,videos}.ts',
        'src/renderer/voice/watch-link/livekit-watch-room.ts',
        // Background blur's worker, insertable streams and canvases, which jsdom lacks; the
        // voice end-to-end test runs them, and blur-health.ts and the camera are tested.
        'src/renderer/voice/blur/{worker-blur,blur-worker,compose}.ts',
        // Web Audio, which jsdom lacks; the logic of which cue plays is cues.ts's, tested,
        // and the application sound's player is pcm-player.ts's, tested.
        'src/renderer/voice/web-audio-cues.ts',
        'src/renderer/voice/app-audio/{track,worklet}.ts',
        // The voice view check draws videos on canvases; the visual suite renders it.
        'src/renderer/dev/{VoiceViewCheck.tsx,demo-room.ts,WatchLinkCheck.tsx}',
        'src/renderer/test-setup.ts',
        '**/*.d.ts',
      ],
      reporter: ['text', 'html'],
      thresholds: { lines: 96, branches: 94, functions: 95, statements: 96 },
    },
  },
});
