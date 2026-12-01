// Voice against a real partycast-server and a real LiveKit, with Chromium's fake
// microphone playing a voice-like sound (fake-voice.ts): joining a voice channel connects
// to LiveKit through the server's own origin, LiveKit tells the server, and the server
// tells the app who is in the channel; the sound lights the speaking indicator; muting
// stops the microphone and reaches the server and comes back; the network panel measures
// voice; leaving stops the microphone and empties the channel.
// `mise run test:desktop-voice` starts LiveKit and the server.

import { expect, type Page, test } from '@playwright/test';

import { fakeVoice } from './fake-voice';
import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile, withApp } from './support';

const appInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const seedInvitation = process.env.PARTYCAST_E2E_UI_INVITATION ?? '';
const NAME = 'Desktop voice test';
/** Joining voice waits on LiveKit and its webhook to the server. */
const VOICE_TIMEOUT = 20_000;

let profile: string;
let fakeMedia: string[];

test.beforeAll(async () => {
  expect(appInvitation, 'run `mise run test:desktop-voice`').not.toBe('');
  profile = await temporaryProfile();
  fakeMedia = await fakeVoice(profile);
  const host = await joinAsMember(seedInvitation, 'Lounge host');
  await host.createChannel('Lounge', 'voice');
});

test.afterAll(async () => {
  await removeProfile(profile);
});

const voiceChannels = (page: Page) => page.getByRole('region', { name: 'Voice channels' });
const voicePanel = (page: Page) => page.getByRole('region', { name: 'Voice', exact: true });
const inLounge = (page: Page) => voiceChannels(page).locator('[data-voice-member]');

declare global {
  interface Window {
    /** Every microphone track the app opened, recorded by `recordMicrophones`. */
    microphones?: MediaStreamTrack[];
  }
}

/** Records the microphone tracks the app opens, to check that they stop. */
async function recordMicrophones(page: Page): Promise<void> {
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const open = devices.getUserMedia.bind(devices);
    window.microphones = [];
    devices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      window.microphones?.push(...stream.getAudioTracks());
      return stream;
    };
  });
}

/** The states of the microphone tracks opened so far: `live` or `ended`. */
const microphoneStates = (page: Page) =>
  page.evaluate(() => (window.microphones ?? []).map((track) => track.readyState));

test('joins a voice channel, speaks, mutes, is measured and leaves', async () => {
  await withApp(
    profile,
    async (page) => {
      await page.getByLabel('Your nickname').fill('Lia');
      await page.getByRole('button', { name: 'Join server' }).click();
      await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
      await joinLounge(page);
      await speakAndMute(page);
      await measure(page);
      await test.step('leaving empties the channel', async () => {
        await voicePanel(page).getByRole('button', { name: 'Leave voice' }).click();
        await expect(voicePanel(page)).toHaveCount(0);
        await expect.poll(() => microphoneStates(page)).not.toContain('live');
        await expect(inLounge(page)).toHaveCount(0, { timeout: VOICE_TIMEOUT });
      });
    },
    [appInvitation.replace(/^http:/, 'partycast:'), ...fakeMedia],
  );
});

async function joinLounge(page: Page): Promise<void> {
  await test.step('joining connects, and the server lists the member in the channel', async () => {
    await recordMicrophones(page);
    await voiceChannels(page)
      .getByRole('button', { name: /^Join Lounge/ })
      .click();
    await expect(voicePanel(page).getByRole('status')).toHaveText('Voice connected', {
      timeout: VOICE_TIMEOUT,
    });
    await expect(voicePanel(page)).toContainText(`Lounge · ${NAME}`);
    await expect(inLounge(page)).toHaveCount(1, { timeout: VOICE_TIMEOUT });
    await expect(inLounge(page)).toContainText('Lia');
  });
}

async function speakAndMute(page: Page): Promise<void> {
  await test.step('the fake microphone speaks', async () => {
    await expect(voiceChannels(page).locator('.voice-member--speaking')).toContainText('Lia', {
      timeout: VOICE_TIMEOUT,
    });
  });
  await test.step('muting stops the microphone, reaches the server and comes back', async () => {
    expect(await microphoneStates(page)).toContain('live');
    await voicePanel(page).getByRole('button', { name: 'Mute' }).click();
    await expect(inLounge(page)).toContainText('Muted', { timeout: VOICE_TIMEOUT });
    await expect.poll(() => microphoneStates(page)).not.toContain('live');
    await voicePanel(page).getByRole('button', { name: 'Mute' }).click();
    await expect(inLounge(page)).not.toContainText('Muted', { timeout: VOICE_TIMEOUT });
    await expect.poll(() => microphoneStates(page)).toContain('live');
  });
}

async function measure(page: Page): Promise<void> {
  await test.step('the network panel has a voice section', async () => {
    await page.getByRole('button', { name: 'Connected Connection details' }).click();
    const panel = page.getByRole('dialog', { name: `Connection to ${NAME}` });
    const voice = panel.locator('.network-panel__section', {
      has: page.getByRole('heading', { name: 'Voice', exact: true }),
    });
    await expect(voice).toContainText('Quality');
    await expect(voice.locator('.network-panel__fact', { hasText: 'Round trip' })).toContainText(
      'ms',
      { timeout: VOICE_TIMEOUT },
    );
    await page.keyboard.press('Escape');
  });
}
