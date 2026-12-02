// Screen sharing against a real partycast-server and a real LiveKit, with two apps: Ana
// shares the virtual display, chosen in the main process's picker, which shows the share
// starting and closes once it is live (ADR 0036); the server marks her LIVE; Bruno
// watches her share in his voice view; when she stops, his stream goes and her capture
// ends; and when Bruno leaves voice while sharing, his capture ends too. A share the
// system refuses shows why in the picker, and a fresh choice there shares; one cancelled
// while it starts leaves no capture behind.
// `mise run test:desktop-voice` starts LiveKit and the server.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { answerPicker, displayMedia, nextPicker, shareFirstScreen, startingIn } from './picker';
import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile } from './support';
import { inVoiceChannel, liveMark, MEDIA_TIMEOUT, member, streams, voicePanel } from './voice-app';

let invitation = '';

let profiles: string[];

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt(3));
  profiles = await Promise.all([temporaryProfile(), temporaryProfile()]);
  const host = await joinAsMember(invitation, 'Stage host');
  await host.createChannel('Stage', 'voice');
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

/** Opens the app on `profile`, joined as `nickname`, in voice in Stage. */
const inStage = <T>(
  profile: string,
  nickname: string,
  run: (page: Page, app: ElectronApplication) => Promise<T>,
) => inVoiceChannel({ profile, nickname, invitation, channel: 'Stage' }, run);

declare global {
  interface Window {
    /** Every screen capture track the app opened, recorded by `recordCaptures`. */
    captures?: MediaStreamTrack[];
    /** Lets a capture held by `recordCaptures` reach the app. */
    releaseCapture?: () => void;
    /** The browser's own `getDisplayMedia`, which `recordCaptures` wraps. */
    openDisplayMedia?: MediaDevices['getDisplayMedia'];
  }
}

/**
 * Records the screen capture tracks the app opens, to check that they end. `refuseFirst`
 * makes the first capture fail as a system that refuses it does; `hold` keeps each
 * captured stream from the app until `releaseCapture`, so the share stays starting.
 */
async function recordCaptures(
  page: Page,
  options: { refuseFirst?: boolean; hold?: boolean } = {},
): Promise<void> {
  await page.evaluate(({ refuseFirst, hold }) => {
    const devices = navigator.mediaDevices;
    // The browser's own, kept from the first time: wrapping a wrapper would record twice.
    window.openDisplayMedia ??= devices.getDisplayMedia.bind(devices);
    const open = window.openDisplayMedia;
    let refuse = refuseFirst ?? false;
    window.captures = [];
    devices.getDisplayMedia = async (constraints) => {
      if (refuse) {
        refuse = false;
        throw new DOMException('refused by the test', 'NotAllowedError');
      }
      const stream = await open(constraints);
      window.captures?.push(...stream.getTracks());
      if (hold) {
        await new Promise<void>((resolve) => (window.releaseCapture = resolve));
      }
      return stream;
    };
  }, options);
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
        const opened = nextPicker(anaApp);
        await voicePanel(ana).getByRole('button', { name: 'Share your screen' }).click();
        const picker = await opened;
        const closed = picker.waitForEvent('close', { timeout: MEDIA_TIMEOUT });
        await shareFirstScreen(picker);
        await expect(voicePanel(ana)).toContainText('You are sharing your screen', {
          timeout: MEDIA_TIMEOUT,
        });
        await closed;
        expect(await captureStates(ana)).toContain('live');
      });
      await test.step('the server marks her LIVE, and Bruno watches', async () => {
        await expect(liveMark(bruno, 'Ana', 'screen')).toBeVisible({ timeout: MEDIA_TIMEOUT });
        await bruno
          .getByRole('region', { name: 'Voice channels' })
          .getByRole('button', { name: 'Watch Ana’s screen' })
          .click();
        const video = streams(bruno).getByLabel('Ana’s screen', { exact: true });
        await expect
          .poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth), {
            timeout: MEDIA_TIMEOUT,
          })
          .toBeGreaterThan(0);
      });
      await test.step('when she stops, his stream goes and her capture ends', async () => {
        // From the title bar, which shows the share on every screen.
        const titleBar = ana.getByRole('banner').filter({ hasText: 'Sharing your screen' });
        await titleBar.getByRole('button', { name: 'Stop sharing' }).click();
        await expect(streams(bruno)).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
        await expect(liveMark(bruno, 'Ana', 'screen')).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
        await expect.poll(() => captureStates(ana)).not.toContain('live');
      });
      await test.step('the system refuses: the picker says why, and Ana chooses again', async () => {
        await recordCaptures(ana, { refuseFirst: true });
        const opened = nextPicker(anaApp);
        await voicePanel(ana).getByRole('button', { name: 'Share your screen' }).click();
        const picker = await opened;
        await shareFirstScreen(picker);
        await expect(picker.getByRole('alert')).toContainText(
          'Your system didn’t let PartyCast capture the screen.',
          { timeout: MEDIA_TIMEOUT },
        );
        // Shown once, in the picker: the voice panel does not repeat it.
        await expect(voicePanel(ana).getByRole('alert')).toHaveCount(0);
        const closed = picker.waitForEvent('close', { timeout: MEDIA_TIMEOUT });
        await picker.getByRole('button', { name: 'Choose again' }).click();
        await shareFirstScreen(picker);
        await closed;
        await expect(liveMark(bruno, 'Ana', 'screen')).toBeVisible({ timeout: MEDIA_TIMEOUT });
        expect(await captureStates(ana)).toEqual(['live']);
        await voicePanel(ana).getByRole('button', { name: 'Stop sharing' }).first().click();
        await expect(liveMark(bruno, 'Ana', 'screen')).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
      });
      await test.step('cancelled while it starts, the share leaves no capture', async () => {
        await recordCaptures(ana, { hold: true });
        const opened = nextPicker(anaApp);
        await voicePanel(ana).getByRole('button', { name: 'Share your screen' }).click();
        const picker = await opened;
        await shareFirstScreen(picker);
        await expect.poll(() => captureStates(ana), { timeout: MEDIA_TIMEOUT }).toEqual(['live']);
        await expect(startingIn(picker)).toBeVisible();
        await answerPicker(picker, 'Cancel');
        await ana.evaluate(() => window.releaseCapture?.());
        await expect.poll(() => captureStates(ana), { timeout: MEDIA_TIMEOUT }).toEqual(['ended']);
        await expect(voicePanel(ana)).not.toContainText('sharing your screen');
        await expect(liveMark(bruno, 'Ana', 'screen')).toHaveCount(0);
      });
      await test.step('leaving voice ends a share too', async () => {
        await recordCaptures(bruno);
        const picker = nextPicker(brunoApp);
        await voicePanel(bruno).getByRole('button', { name: 'Share your screen' }).click();
        await shareFirstScreen(await picker);
        await expect(liveMark(ana, 'Bruno', 'screen')).toBeVisible({ timeout: MEDIA_TIMEOUT });
        await voicePanel(bruno).getByRole('button', { name: 'Leave voice' }).click();
        await expect.poll(() => captureStates(bruno)).not.toContain('live');
        await expect(member(ana, 'Bruno')).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
      });
    });
  });
});
