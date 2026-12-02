// The voice view against a real partycast-server and a real LiveKit, with three apps:
// Nina and Otto share the virtual display; Rita sees everyone as cards, watches both
// shares side by side, focuses one over the other, takes Otto's full screen and back,
// removes one, which unsubscribes it, and is back at the people when the other ends;
// Nina sees Rita among those watching her share while she does.
// On Linux a share has no sound (Electron captures system audio on Windows only), so the
// per-stream mute shows as "no sound" here; unit tests cover muting.
// `mise run test:desktop-voice` starts LiveKit and the server.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile } from './support';
import { pictureWidth, recordConnections, share, videosReceived } from './video-flow';
import { inVoiceChannel, liveMark, MEDIA_TIMEOUT, stage, streams, voicePanel } from './voice-app';

let invitation = '';

let profiles: string[];

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt(4));
  profiles = await Promise.all([temporaryProfile(), temporaryProfile(), temporaryProfile()]);
  const host = await joinAsMember(invitation, 'Arcade host');
  await host.createChannel('Arcade', 'voice');
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

type Run = (page: Page, app: ElectronApplication) => Promise<void>;

/** Opens the app on profile `index`, joined as `nickname`, in voice in Arcade. */
const inArcade = (
  index: number,
  nickname: string,
  run: Run,
  prepare?: (page: Page) => Promise<void>,
) =>
  inVoiceChannel(
    {
      profile: profiles[index] ?? '',
      nickname,
      invitation,
      channel: 'Arcade',
      ...(prepare ? { prepare } : {}),
    },
    run,
  );

test('watches two shares, focuses, goes full screen, and removes one', async () => {
  await inArcade(0, 'Nina', async (nina, ninaApp) => {
    await share(nina, ninaApp);
    await inArcade(1, 'Otto', async (otto, ottoApp) => {
      await share(otto, ottoApp);
      await inArcade(2, 'Rita', (rita) => watch(rita, { nina, otto }), recordConnections);
    });
  });
});

async function watch(rita: Page, sharers: { nina: Page; otto: Page }): Promise<void> {
  const { nina, otto } = sharers;
  await test.step('Nina sees nobody watching her share yet', async () => {
    await expect(voicePanel(nina)).toContainText('Nobody is watching yet');
  });
  await test.step('Rita sees everyone as cards, and nothing is watched by itself', async () => {
    const people = stage(rita).getByRole('list', { name: 'People in Arcade' });
    await expect(people.getByRole('listitem')).toHaveCount(3, { timeout: MEDIA_TIMEOUT });
    await expect(liveMark(rita, 'Otto', 'screen')).toBeVisible({ timeout: MEDIA_TIMEOUT });
    expect(await videosReceived(rita)).toBe(0);
  });
  await test.step('she watches both, side by side', async () => {
    await stage(rita).getByRole('button', { name: 'Watch Nina’s screen' }).click();
    await stage(rita).getByRole('button', { name: 'Watch Otto’s screen' }).click();
    await expect(streams(rita)).toHaveAttribute('data-count', '2');
    for (const name of ['Nina', 'Otto']) {
      await expect
        .poll(() => pictureWidth(rita, name), { timeout: MEDIA_TIMEOUT })
        .toBeGreaterThan(0);
    }
    await expect.poll(() => videosReceived(rita), { timeout: MEDIA_TIMEOUT }).toBe(2);
    await expect(streams(rita).getByText('Nina’s screen has no sound')).toBeVisible();
  });
  await focusAndFullscreen(rita);
  await test.step('Nina sees Rita watching her share', async () => {
    const audience = voicePanel(nina).locator('.audience');
    await expect(audience).toContainText('1 watching', { timeout: MEDIA_TIMEOUT });
    await expect(audience).toContainText('Rita');
  });
  await test.step('removing one unsubscribes it; when the other ends, the people return', async () => {
    await streams(rita).getByRole('button', { name: 'Stop watching Nina’s screen' }).click();
    await expect(streams(rita)).toHaveAttribute('data-count', '1');
    await expect(voicePanel(nina)).toContainText('Nobody is watching yet', {
      timeout: MEDIA_TIMEOUT,
    });
    await expect.poll(() => videosReceived(rita), { timeout: MEDIA_TIMEOUT }).toBe(1);
    const titleBar = otto.getByRole('banner').filter({ hasText: 'Sharing your screen' });
    await titleBar.getByRole('button', { name: 'Stop sharing' }).click();
    await expect(streams(rita)).toHaveCount(0, { timeout: MEDIA_TIMEOUT });
    await expect(stage(rita).getByRole('list', { name: 'People in Arcade' })).toBeVisible();
    await expect.poll(() => videosReceived(rita), { timeout: MEDIA_TIMEOUT }).toBe(0);
  });
}

async function focusAndFullscreen(rita: Page): Promise<void> {
  const tile = (key: string) => streams(rita).locator(`[data-video="${key}"]`);
  const otto = await memberKey(rita, 'Otto');
  await test.step('she focuses Otto’s, with Nina’s as a thumbnail, and Escape unfocuses', async () => {
    await streams(rita).getByRole('button', { name: 'Focus on Otto’s screen' }).click();
    await expect(tile(otto)).toHaveAttribute('data-layout', 'focused');
    await expect(streams(rita).locator('[data-layout="thumbnail"]')).toHaveCount(1);
    await rita.keyboard.press('Escape');
    await expect(tile(otto)).toHaveAttribute('data-layout', 'tile');
  });
  await test.step('full screen follows the document, and leaving keeps the focus', async () => {
    await streams(rita).getByRole('button', { name: 'Watch Otto’s screen full screen' }).click();
    await expect.poll(() => fullscreenVideo(rita)).toBe(otto);
    await streams(rita).getByRole('button', { name: 'Leave full screen' }).click();
    await expect.poll(() => fullscreenVideo(rita)).toBe('');
    await expect(tile(otto)).toHaveAttribute('data-layout', 'focused');
  });
}

/** The key of the stream tile in full screen, or `''`. */
const fullscreenVideo = (page: Page) =>
  page.evaluate(() => document.fullscreenElement?.getAttribute('data-video') ?? '');

/** The key of `name`'s screen share, from its tile. */
async function memberKey(page: Page, name: string): Promise<string> {
  const video = streams(page).getByLabel(`${name}’s screen`, { exact: true });
  return (await video.locator('xpath=ancestor::li[1]').getAttribute('data-video')) ?? '';
}
