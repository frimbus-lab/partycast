// Watch links against a real partycast-server and a real LiveKit (voice.md §8): Ana shares
// the virtual display and invites browser guests; plain Chromium pages, not the app, open
// the link, the real watch page, which shows her screen and plays her microphone. Ana and
// the guests see how many watch, and nobody's name; Bruno, in the channel, sees that her
// share is open on the web; the count goes back when a guest leaves, and "Stop web
// watching" ends the guest's stream. With Ana muted, no microphone with sound reaches the guest until she
// unmutes. `mise run test:desktop-voice` starts LiveKit and the server, with watch links on.

import { type Browser, type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { nextPicker, shareFirstScreen } from './picker';
import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile } from './support';
import { inVoiceChannel, MEDIA_TIMEOUT, member, voicePanel } from './voice-app';
import {
  expectSilence,
  expectSound,
  guestBrowser,
  guestCount,
  guestHeading,
  guestVideo,
  leaveGuest,
  openGuest,
  sounds,
} from './watch-guest';

let invitation = '';
let profiles: string[];
let browser: Browser;

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt(3));
  profiles = await Promise.all([temporaryProfile(), temporaryProfile()]);
  const host = await joinAsMember(invitation, 'Stage host');
  await host.createChannel('Stage', 'voice');
  browser = await guestBrowser();
});

test.afterAll(async () => {
  await browser?.close();
  await Promise.all(profiles.map(removeProfile));
});

const inStage = <T>(
  profile: string,
  nickname: string,
  run: (page: Page, app: ElectronApplication) => Promise<T>,
) => inVoiceChannel({ profile, nickname, invitation, channel: 'Stage' }, run);

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Watch in a browser' });

/** Ana's invitation: creates a link and returns its address. */
async function createLink(page: Page): Promise<string> {
  const invite = voicePanel(page).getByRole('button', { name: 'Invite to watch in a browser' });
  await invite.click();
  await dialog(page).getByRole('button', { name: 'Create link' }).click();
  const link = dialog(page).getByLabel('Link for guests');
  await expect(link).toHaveValue(/\/watch#[a-z2-7]{26}$/, { timeout: MEDIA_TIMEOUT });
  return link.inputValue();
}

/** The guest's video plays: its time moves on and it has a size, at most 720p. */
async function expectPlaying(guest: Page): Promise<void> {
  await expect
    .poll(async () => (await guestVideo(guest)).time, { timeout: MEDIA_TIMEOUT })
    .toBeGreaterThan(1);
  const { width, height } = await guestVideo(guest);
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  expect(height).toBeLessThanOrEqual(720);
}

test('a browser guest watches a share by its link, and stops when it ends', async () => {
  const [anaProfile = '', brunoProfile = ''] = profiles;
  await inStage(anaProfile, 'Ana', async (ana, anaApp) => {
    await inStage(brunoProfile, 'Bruno', async (bruno) => {
      await test.step('Ana shares her screen', async () => {
        const opened = nextPicker(anaApp);
        await voicePanel(ana).getByRole('button', { name: 'Share your screen' }).click();
        await shareFirstScreen(await opened);
        await expect(voicePanel(ana)).toContainText('You are sharing your screen', {
          timeout: MEDIA_TIMEOUT,
        });
      });
      const link = await test.step('she invites guests to watch in a browser', () =>
        createLink(ana));
      let guest = await openGuest(browser, link);
      await test.step('a guest watches her screen on the page, and hears her microphone', async () => {
        await expect(guestHeading(guest)).toHaveText('Ana’s screen on Desktop voice test', {
          timeout: MEDIA_TIMEOUT,
        });
        await expectPlaying(guest);
        // The share carries no sound on Linux: what the page plays is her microphone.
        await expectSound(guest, MEDIA_TIMEOUT);
      });
      await test.step('Ana and the guest see one watching; Bruno sees the share on the web', async () => {
        await expect(dialog(ana).getByText('1 of 10 watching')).toBeVisible({
          timeout: MEDIA_TIMEOUT,
        });
        await expect(guestCount(guest)).toHaveText('1 watching', { timeout: MEDIA_TIMEOUT });
        await expect(member(bruno, 'Ana')).toContainText('On the web · 1', {
          timeout: MEDIA_TIMEOUT,
        });
      });
      await test.step('a second guest makes two for everyone, and none when it leaves', async () => {
        const second = await openGuest(browser, link);
        await expectPlaying(second);
        await expect(dialog(ana).getByText('2 of 10 watching')).toBeVisible({
          timeout: MEDIA_TIMEOUT,
        });
        await expect(guestCount(guest)).toHaveText('2 watching', { timeout: MEDIA_TIMEOUT });
        await expect(guestCount(second)).toHaveText('2 watching', { timeout: MEDIA_TIMEOUT });
        await leaveGuest(second);
        await expect(dialog(ana).getByText('1 of 10 watching')).toBeVisible({
          timeout: MEDIA_TIMEOUT,
        });
        await expect(guestCount(guest)).toHaveText('1 watching', { timeout: MEDIA_TIMEOUT });
        await leaveGuest(guest);
        await expect(dialog(ana).getByText('Nobody is watching yet.')).toBeVisible({
          timeout: MEDIA_TIMEOUT,
        });
        await expect(member(bruno, 'Ana')).toContainText('On the web · 0', {
          timeout: MEDIA_TIMEOUT,
        });
        // A guest again, for the link to end on.
        guest = await openGuest(browser, link);
        await expectPlaying(guest);
      });
      await test.step('stopping web watching ends the guest’s stream', async () => {
        await dialog(ana).getByRole('button', { name: 'Stop web watching' }).click();
        await expect(guestHeading(guest)).toHaveText('The stream has ended', {
          timeout: MEDIA_TIMEOUT,
        });
        await expect(dialog(ana).getByLabel('Link for guests')).toHaveCount(0);
        await expect(dialog(ana)).toContainText('Web watching has ended.');
        await expect(member(bruno, 'Ana')).not.toContainText('On the web', {
          timeout: MEDIA_TIMEOUT,
        });
        await dialog(ana).getByRole('button', { name: 'Cancel' }).click();
      });
      await test.step('muted, Ana’s microphone reaches no guest until she unmutes', async () => {
        const mute = voicePanel(ana).getByRole('button', { name: 'Mute', exact: true });
        await mute.click();
        await expect(mute).toHaveAttribute('aria-pressed', 'true');
        const muted = await openGuest(browser, await createLink(ana));
        await dialog(ana).getByRole('button', { name: 'Done' }).click();
        await expectPlaying(muted);
        // Nothing was published to play: the microphone never opened in the watch room.
        expect(await sounds(muted)).toBe(0);
        await mute.click();
        await expectSound(muted, MEDIA_TIMEOUT);
        await mute.click();
        await expectSilence(muted, MEDIA_TIMEOUT);
        await muted.close();
      });
      await guest.close();
    });
  });
});
