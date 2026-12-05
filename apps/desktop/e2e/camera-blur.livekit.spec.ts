// Background blur against a real LiveKit (ADR 0037), with Chromium's fake camera showing
// a still checkerboard: sharp edges everywhere and no person, so the segmenter marks all
// of it background, and with blur on what Cora publishes (her preview shows the published
// track) loses its edges. (Chromium's own moving test pattern will not do: the model takes
// its bright disc for part of a person, at some angles.) The runner has no GPU, so WebGL,
// which MediaPipe's segmenter needs, runs in software (`--enable-unsafe-swiftshader`, a
// test-only switch); the real WebAssembly, model and Content Security Policy are used.
// That blur fails closed is tested as a rule in blur-rule.test.ts: no Chromium switch
// reliably takes WebGL away from the blur worker here (`--disable-3d-apis` leaves it), so
// a failure to start cannot be forced in this suite.
// `mise run test:desktop-voice` starts LiveKit and the server.

import { writeFile } from 'node:fs/promises';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile } from './support';
import { inVoiceChannel, MEDIA_TIMEOUT, voicePanel } from './voice-app';

let invitation = '';
let profiles: string[];

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt(3));
  profiles = [await temporaryProfile()];
  const host = await joinAsMember(invitation, 'Blur host');
  await host.createChannel('Booth', 'voice');
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

/**
 * Writes a one-frame Y4M video of a black and white checkerboard of 40-pixel squares, at
 * 640 × 360, for Chromium's fake camera to show (`--use-file-for-fake-video-capture`).
 */
async function checkerboard(path: string): Promise<void> {
  const [width, height, square] = [640, 360, 40];
  const light = Buffer.alloc(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      light[y * width + x] = (Math.floor(x / square) + Math.floor(y / square)) % 2 ? 235 : 16;
    }
  }
  const colour = Buffer.alloc((width / 2) * (height / 2) * 2, 128);
  const header = `YUV4MPEG2 W${width} H${height} F24:1 Ip A1:1 C420jpeg\nFRAME\n`;
  await writeFile(path, Buffer.concat([Buffer.from(header), light, colour]));
}

/** Turns background blur on or off through the app's bridge, as Settings does. */
async function setBlur(page: Page, cameraBlur: boolean): Promise<void> {
  await page.evaluate(async (on) => {
    const { voice } = await window.partycast.settings.get();
    await window.partycast.settings.change({ voice: { ...voice, cameraBlur: on } });
  }, cameraBlur);
}

declare global {
  interface Window {
    /** How sharp the picture `video` shows is, installed by `measureSharpness`. */
    sharpness?: (video: HTMLVideoElement) => number;
  }
}

/**
 * Installs `window.sharpness`: the mean absolute Laplacian of a picture's brightness,
 * drawn at 320 × 180 so a 720p and a 360p picture compare alike. Sharp edges score high; a
 * blurred picture of the same scene scores far lower. (The page's policy forbids `eval`,
 * so the function is installed through Playwright rather than passed as text.)
 */
async function measureSharpness(page: Page): Promise<void> {
  await page.evaluate(() => {
    const [width, height] = [320, 180];
    window.sharpness = (video) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context?.drawImage(video, 0, 0, width, height);
      const data = context?.getImageData(0, 0, width, height).data ?? new Uint8ClampedArray();
      const light = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        return 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
      };
      let sum = 0;
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          const around = light(x - 1, y) + light(x + 1, y) + light(x, y - 1) + light(x, y + 1);
          sum += Math.abs(4 * light(x, y) - around);
        }
      }
      return sum / ((width - 2) * (height - 2));
    };
  });
}

/** The fake camera's own picture, captured apart from the app's, as sharp as it comes. */
const rawSharpness = (page: Page) =>
  page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    const video = Object.assign(document.createElement('video'), { muted: true });
    video.srcObject = stream;
    await video.play();
    await new Promise((resolve) => video.requestVideoFrameCallback(resolve));
    const sharpness = window.sharpness?.(video) ?? 0;
    for (const track of stream.getTracks()) {
      track.stop();
    }
    return sharpness;
  });

const previewSharpness = (preview: Locator) =>
  preview.evaluate((video: HTMLVideoElement) => window.sharpness?.(video) ?? 0);

const cameraButton = (page: Page) =>
  voicePanel(page).getByRole('button', { name: 'Turn on camera' });

test('sends only a blurred camera while blur is on, and the camera itself once it is off', async () => {
  const [profile = ''] = profiles;
  const board = test.info().outputPath('checkerboard.y4m');
  await checkerboard(board);
  await inVoiceChannel(
    {
      profile,
      nickname: 'Cora',
      invitation,
      channel: 'Booth',
      args: ['--enable-unsafe-swiftshader', `--use-file-for-fake-video-capture=${board}`],
    },
    async (page) => {
      await measureSharpness(page);
      const raw = await rawSharpness(page);
      expect(raw).toBeGreaterThan(10);
      await setBlur(page, true);
      await cameraButton(page).click();
      const preview = voicePanel(page).getByLabel('Your camera');
      // Published only once blurred, at 360p.
      await expect
        .poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoWidth), {
          timeout: MEDIA_TIMEOUT,
        })
        .toBe(640);
      // Every frame published is blurred, the first one included.
      expect(await previewSharpness(preview)).toBeLessThan(raw / 10);
      await test.step('turning blur off while live sends the camera itself', async () => {
        await setBlur(page, false);
        await expect
          .poll(() => previewSharpness(preview), { timeout: MEDIA_TIMEOUT })
          .toBeGreaterThan(raw / 2);
      });
      await test.step('and turning it on again blurs it again', async () => {
        await setBlur(page, true);
        await expect
          .poll(() => previewSharpness(preview), { timeout: MEDIA_TIMEOUT })
          .toBeLessThan(raw / 10);
      });
    },
  );
});
