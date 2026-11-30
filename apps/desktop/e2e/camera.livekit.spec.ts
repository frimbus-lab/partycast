// Cameras against a real partycast-server and a real LiveKit, with two apps and
// Chromium's fake camera: Cora's camera opens only when she turns it on; she sees her
// preview and the title bar says so; the server marks her camera on, and Davi watches it
// in his voice view; switching camera keeps one capture open; turning it off ends the
// capture and drops his stream, and leaving voice with it on ends it too.
// `mise run test:desktop-voice` starts LiveKit and the server.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile } from './support';
import { inVoiceChannel, liveMark, MEDIA_TIMEOUT, member, streams, voicePanel } from './voice-app';

const invitation = process.env.PARTYCAST_E2E_CAMERA_INVITATION ?? '';

let profiles: string[];

test.beforeAll(async () => {
  expect(invitation, 'run `mise run test:desktop-voice`').not.toBe('');
  profiles = await Promise.all([temporaryProfile(), temporaryProfile()]);
  const host = await joinAsMember(invitation, 'Camera host');
  await host.createChannel('Studio', 'voice');
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

/** Opens the app on `profile`, joined as `nickname`, in voice in Studio. */
const inStudio = <T>(
  profile: string,
  nickname: string,
  run: (page: Page, app: ElectronApplication) => Promise<T>,
  prepare?: (page: Page) => Promise<void>,
) =>
  inVoiceChannel(
    { profile, nickname, invitation, channel: 'Studio', ...(prepare ? { prepare } : {}) },
    run,
  );

declare global {
  interface Window {
    /** Every camera track the app opened, recorded by `recordCameras`. */
    cameras?: MediaStreamTrack[];
  }
}

/** Records the camera tracks the app opens, to check when they open and that they end. */
async function recordCameras(page: Page): Promise<void> {
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const open = devices.getUserMedia.bind(devices);
    window.cameras = [];
    devices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      window.cameras?.push(...stream.getVideoTracks());
      return stream;
    };
  });
}

const cameraStates = (page: Page) =>
  page.evaluate(() => (window.cameras ?? []).map((track) => track.readyState));

/** How many camera captures are open now. */
const liveCameras = async (page: Page) =>
  (await cameraStates(page)).filter((state) => state === 'live').length;

/** Chooses the second camera in the settings, through the app's bridge, as Settings does. */
async function chooseSecondCamera(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(
      (device) => device.kind === 'videoinput',
    );
    const second = cameras[1];
    if (!second) {
      throw new Error('Chromium gave one fake camera');
    }
    const { devices } = await window.partycast.settings.get();
    const camera = { id: second.deviceId, label: second.label };
    await window.partycast.settings.change({ devices: { ...devices, camera } });
  });
}

/** The width of the picture `video` shows; above zero once frames arrive. */
const pictureWidth = (video: ReturnType<Page['getByLabel']>) =>
  video.evaluate((element: HTMLVideoElement) => element.videoWidth);

const cameraButton = (page: Page) =>
  voicePanel(page).getByRole('button', { name: 'Turn on camera' });

test('turns a camera on only when asked, which another member watches', async () => {
  const [anaProfile = '', brunoProfile = ''] = profiles;
  // Installed before Cora joins: no camera may open on the way into voice either.
  await inStudio(
    anaProfile,
    'Cora',
    (ana) => inStudio(brunoProfile, 'Davi', (bruno) => steps(ana, bruno)),
    recordCameras,
  );
});

async function steps(ana: Page, bruno: Page): Promise<void> {
  await test.step('Cora turns her camera on, and sees herself', async () => {
    expect(await cameraStates(ana)).toEqual([]);
    await cameraButton(ana).click();
    const preview = voicePanel(ana).getByLabel('Your camera');
    await expect.poll(() => pictureWidth(preview), { timeout: MEDIA_TIMEOUT }).toBeGreaterThan(0);
    await expect(ana.getByRole('banner').filter({ hasText: 'Camera on' })).toHaveCount(1);
    expect(await cameraStates(ana)).toEqual(['live']);
  });
  await test.step('the server marks her camera on, and Davi watches it', async () => {
    await expect(liveMark(bruno, 'Cora', 'camera')).toBeVisible({ timeout: MEDIA_TIMEOUT });
    // In Davi's voice view, her card shows her camera; watching it makes it a stream.
    await bruno
      .getByRole('region', { name: 'Voice channels' })
      .getByRole('button', { name: 'Watch Cora’s camera' })
      .click();
    const video = streams(bruno).getByLabel('Cora’s camera', { exact: true });
    await expect.poll(() => pictureWidth(video), { timeout: MEDIA_TIMEOUT }).toBeGreaterThan(0);
  });
  await test.step('switching camera keeps one capture open, still watched', async () => {
    await chooseSecondCamera(ana);
    await expect.poll(() => cameraStates(ana)).toEqual(['ended', 'live']);
    // Settle: a second report of the same change must not open another camera.
    await ana.waitForTimeout(1_000);
    expect(await liveCameras(ana)).toBe(1);
    const video = streams(bruno).getByLabel('Cora’s camera', { exact: true });
    await expect.poll(() => pictureWidth(video), { timeout: MEDIA_TIMEOUT }).toBeGreaterThan(0);
  });
  await test.step('turning it off ends the capture and drops the stream he watched', async () => {
    await cameraButton(ana).click();
    await expect.poll(() => liveCameras(ana)).toBe(0);
    await expect(ana.getByRole('banner').filter({ hasText: /camera/i })).toHaveCount(0);
    await expect(streams(bruno)).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
    await expect(liveMark(bruno, 'Cora', 'camera')).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
  });
  await test.step('leaving voice with the camera on ends it too', async () => {
    await cameraButton(ana).click();
    await expect.poll(() => liveCameras(ana)).toBe(1);
    await voicePanel(ana).getByRole('button', { name: 'Leave voice' }).click();
    await expect.poll(() => liveCameras(ana)).toBe(0);
    await expect(member(bruno, 'Cora')).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
  });
}
