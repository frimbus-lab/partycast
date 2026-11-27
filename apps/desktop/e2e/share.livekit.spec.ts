// Screen sharing against a real partycast-server and a real LiveKit, with two apps: Ana
// shares the virtual display, chosen in the main process's picker; the server marks her
// sharing; Bruno watches her share on the stage; when she stops, his stage closes and her
// capture ends; and when Bruno leaves voice while sharing, his capture ends too. `mise run test:desktop-voice` starts LiveKit and the server.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { displayMedia, nextPicker, shareFirstScreen, steadySources } from './picker';
import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile, withApp } from './support';

const invitation = process.env.PARTYCAST_E2E_SHARE_INVITATION ?? '';
/** Joining waits on LiveKit and its webhook to the server; a share waits on its first frame. */
const MEDIA_TIMEOUT = 20_000;
/**
 * Chromium's fake microphone. Not `--use-fake-ui-for-media-stream`: Chromium then answers
 * `getDisplayMedia()` itself, around the capture gate, and the first step checks that the
 * gate holds without a choice.
 */
const FAKE_MEDIA = ['--use-fake-device-for-media-stream'];

let profiles: string[];

test.beforeAll(async () => {
  expect(invitation, 'run `mise run test:desktop-voice`').not.toBe('');
  profiles = await Promise.all([temporaryProfile(), temporaryProfile()]);
  const host = await joinAsMember(invitation, 'Host');
  await host.createChannel('Stage', 'voice');
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

const voicePanel = (page: Page) => page.getByRole('region', { name: 'Voice', exact: true });
const stage = (page: Page) => page.getByRole('main', { name: 'Screen shares' });
const member = (page: Page, name: string) =>
  page.getByRole('region', { name: 'Voice channels' }).locator('[data-voice-member]', {
    hasText: name,
  });

/** Opens the app on `profile`, joined to the server as `nickname`, in voice in Stage. */
function inStage<T>(
  profile: string,
  nickname: string,
  run: (page: Page, app: ElectronApplication) => Promise<T>,
) {
  const link = invitation.replace(/^http:/, 'partycast:');
  return withApp(
    profile,
    async (page, app) => {
      await steadySources(app);
      await page.getByLabel('Your nickname').fill(nickname);
      await page.getByRole('button', { name: 'Join server' }).click();
      await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
      await page.getByRole('button', { name: /^Join Stage/ }).click();
      await expect(voicePanel(page).getByRole('status').first()).toHaveText('Voice connected', {
        timeout: MEDIA_TIMEOUT,
      });
      return run(page, app);
    },
    [link, ...FAKE_MEDIA],
  );
}

declare global {
  interface Window {
    /** Every screen capture track the app opened, recorded by `recordCaptures`. */
    captures?: MediaStreamTrack[];
  }
}

/** Records the screen capture tracks the app opens, to check that they end. */
async function recordCaptures(page: Page): Promise<void> {
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const open = devices.getDisplayMedia.bind(devices);
    window.captures = [];
    devices.getDisplayMedia = async (constraints) => {
      const stream = await open(constraints);
      window.captures?.push(...stream.getTracks());
      return stream;
    };
  });
}

const captureStates = (page: Page) =>
  page.evaluate(() => (window.captures ?? []).map((track) => track.readyState));

test('shares a screen chosen in the picker, which another member watches', async () => {
  const [anaProfile = '', brunoProfile = ''] = profiles;
  await inStage(anaProfile, 'Ana', async (ana, anaApp) => {
    await inStage(brunoProfile, 'Bruno', async (bruno, brunoApp) => {
      await test.step('Ana shares the screen she chose', async () => {
        expect(await displayMedia(ana)).toBe('NotAllowedError');
        await recordCaptures(ana);
        const picker = nextPicker(anaApp);
        await voicePanel(ana).getByRole('button', { name: 'Share your screen' }).click();
        await shareFirstScreen(await picker);
        await expect(voicePanel(ana)).toContainText('You are sharing your screen', {
          timeout: MEDIA_TIMEOUT,
        });
        expect(await captureStates(ana)).toContain('live');
      });
      await test.step('the server marks her sharing, and Bruno watches', async () => {
        await expect(member(bruno, 'Ana').getByTitle('Sharing their screen')).toBeVisible({
          timeout: MEDIA_TIMEOUT,
        });
        await bruno.getByRole('button', { name: 'Watch Ana’s screen' }).click();
        const video = stage(bruno).getByLabel('Ana');
        await expect
          .poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth), {
            timeout: MEDIA_TIMEOUT,
          })
          .toBeGreaterThan(0);
      });
      await test.step('when she stops, his stage closes and her capture ends', async () => {
        // From the title bar, which shows the share on every screen.
        const titleBar = ana.getByRole('banner').filter({ hasText: 'Sharing your screen' });
        await titleBar.getByRole('button', { name: 'Stop sharing' }).click();
        await expect(stage(bruno)).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
        await expect(member(bruno, 'Ana').getByTitle('Sharing their screen')).toHaveCount(0, {
          timeout: MEDIA_TIMEOUT,
        });
        await expect.poll(() => captureStates(ana)).not.toContain('live');
      });
      await test.step('leaving voice ends a share too', async () => {
        await recordCaptures(bruno);
        const picker = nextPicker(brunoApp);
        await voicePanel(bruno).getByRole('button', { name: 'Share your screen' }).click();
        await shareFirstScreen(await picker);
        await expect(member(ana, 'Bruno').getByTitle('Sharing their screen')).toBeVisible({
          timeout: MEDIA_TIMEOUT,
        });
        await voicePanel(bruno).getByRole('button', { name: 'Leave voice' }).click();
        await expect.poll(() => captureStates(bruno)).not.toContain('live');
        await expect(member(ana, 'Bruno')).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
      });
    });
  });
});
