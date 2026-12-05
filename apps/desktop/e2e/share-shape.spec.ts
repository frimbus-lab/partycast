// A share keeps its shape (issue #71, item 4): a screen that is not 16:9 is scaled to fit
// the preset's 1920×1080 box, never stretched or cropped to fill it. Each screen here is a
// virtual X server of that size, so Chromium's own display capture answers, with the
// constraints LiveKit builds from the share's options (share-options.test.ts pins them).

import { type ChildProcess, spawn } from 'node:child_process';

import { _electron as electron, expect, type Page, test } from '@playwright/test';

import { nextPicker, pickIn, settle, shareFirstScreen, steadySources } from './picker';
import { MAIN, removeProfile, temporaryProfile } from './support';

test.skip(process.platform !== 'linux', 'the screens are virtual X servers');

/** What LiveKit asks `getDisplayMedia` for a Full HD 60 fps share with no sound. */
const SHARE_CONSTRAINTS = {
  audio: false,
  video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: 60 },
  selfBrowserSurface: 'exclude',
  surfaceSwitching: 'exclude',
  systemAudio: 'exclude',
};

const SCREENS = [
  { name: 'an ultrawide screen', width: 3440, height: 1440 },
  { name: 'a 16:10 screen', width: 1920, height: 1200 },
  { name: 'a portrait screen, as a tall window would be', width: 1080, height: 1920 },
];

/** Starts an X server with one screen of `width`×`height`; resolves with it and its display. */
function virtualScreen(width: number, height: number) {
  const server = spawn(
    'Xvfb',
    ['-displayfd', '3', '-nolisten', 'tcp', '-screen', '0', `${width}x${height}x24`],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] },
  );
  const display = new Promise<string>((resolve, reject) => {
    server.stdio[3]?.once('data', (data: Buffer) => resolve(`:${data.toString().trim()}`));
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`Xvfb exited with ${code}`)));
  });
  return { server, display };
}

/**
 * The size of the frames the page captures from the screen chosen in the picker, once one
 * has arrived: until then the track's settings give the size asked for, not the frames'.
 */
function capturedSize(page: Page) {
  return page.evaluate(async (constraints) => {
    const stream = await navigator.mediaDevices.getDisplayMedia(
      constraints as DisplayMediaStreamOptions,
    );
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    try {
      await video.play();
      await new Promise((resolve) => video.requestVideoFrameCallback(resolve));
      return { width: video.videoWidth, height: video.videoHeight };
    } finally {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
  }, SHARE_CONSTRAINTS);
}

/** Launches the app on `display`, shares its one screen, and returns the captured size. */
async function shareOn(display: string, profile: string) {
  const app = await electron.launch({
    args: [MAIN, `--user-data-dir=${profile}`],
    env: { ...process.env, DISPLAY: display },
  });
  try {
    const page = await app.firstWindow();
    await steadySources(app);
    const picker = nextPicker(app);
    const picked = pickIn(page);
    await shareFirstScreen(await picker);
    expect(await picked).toMatchObject({ ok: true });
    const size = await capturedSize(page);
    await settle(page, { ok: true });
    return size;
  } finally {
    await app.close();
  }
}

let profile: string;
let server: ChildProcess | undefined;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  server?.kill();
  server = undefined;
  await removeProfile(profile);
});

for (const screen of SCREENS) {
  test(`a share of ${screen.name} fits the preset's box in its own shape`, async () => {
    const started = virtualScreen(screen.width, screen.height);
    server = started.server;
    const { width, height } = await shareOn(await started.display, profile);
    expect(width).toBeLessThanOrEqual(1920);
    expect(height).toBeLessThanOrEqual(1080);
    // Scaled down as far as the box needs, and no further: one side meets it.
    expect(width === 1920 || height === 1080).toBe(true);
    // Neither stretched nor cropped: the shape is the screen's, within a pixel of rounding.
    expect(Math.abs(width / height - screen.width / screen.height)).toBeLessThan(
      2 / Math.min(width, height),
    );
  });
}
