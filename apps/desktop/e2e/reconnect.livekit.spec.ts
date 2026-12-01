// Full LiveKit reconnects against a real partycast-server and a real LiveKit (issues #32
// and #33): Sam shares the virtual display and Vic watches it. Vic's own connection starts
// over, and the share is still watched, the same tile, with its picture flowing again;
// then Sam's does, which Vic sees as Sam leaving and joining again, and Vic keeps watching
// without pressing LIVE, with its picture flowing again, while Sam's audience still lists
// Vic; and once more when LiveKit asks Sam to leave and join again, which Vic sees as Sam
// leaving, the tile waiting for the picture meanwhile. The apps force the reconnect through the test hook of an unpackaged build
// (`window.partycastTest`, renderer/voice/test-hooks.ts), which LiveKit performs as it does
// when it cannot resume a lost connection. `mise run test:desktop-voice` starts LiveKit
// and the server.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { joinAsMember } from './rest-member';
import { removeProfile, temporaryProfile } from './support';
import { framesShown, recordConnections, share, videosReceived } from './video-flow';
import { inVoiceChannel, liveMark, MEDIA_TIMEOUT, stage, streams, voicePanel } from './voice-app';

let invitation = '';
let profiles: string[];

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt(3));
  profiles = await Promise.all([temporaryProfile(), temporaryProfile()]);
  const host = await joinAsMember(invitation, 'Den host');
  await host.createChannel('Den', 'voice');
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

type Run = (page: Page, app: ElectronApplication) => Promise<void>;

/** Opens the app on profile `index`, joined as `nickname`, in voice in Den. */
const inDen = (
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
      channel: 'Den',
      ...(prepare ? { prepare } : {}),
    },
    run,
  );

/**
 * Starts `page`'s voice connection over, and waits until voice is connected again: `lost`
 * as after a lost signal connection, `asked` as when LiveKit asks the member to leave and
 * join again (TestHooks).
 */
async function reconnect(page: Page, how: 'lost' | 'asked'): Promise<void> {
  await page.evaluate((how) => {
    if (!window.partycastTest) {
      throw new Error('No test hooks: is this a packaged build?');
    }
    const hooks = window.partycastTest;
    return how === 'lost' ? hooks.fullReconnect() : hooks.leaveAndReconnect();
  }, how);
  // A full reconnect takes a second or so: long enough to see it under way.
  const status = voicePanel(page).getByRole('status').first();
  await expect(status).not.toHaveText('Voice connected');
  await expect(status).toHaveText('Voice connected', { timeout: MEDIA_TIMEOUT });
}

/** Waits until Sam's screen plays in Vic's tile, its frames and bytes arriving. */
async function samPlays(vic: Page): Promise<void> {
  await expect.poll(() => framesShown(vic, 'Sam'), { timeout: MEDIA_TIMEOUT }).toBeGreaterThan(0);
  await expect.poll(() => videosReceived(vic), { timeout: MEDIA_TIMEOUT }).toBe(1);
  await expect(streams(vic).getByText('Waiting for the picture…')).toHaveCount(0);
}

test('keeps a watched share through the viewer’s and the sharer’s full reconnects', async () => {
  await inDen(0, 'Sam', async (sam, samApp) => {
    await share(sam, samApp);
    await inDen(1, 'Vic', (vic) => reconnects(vic, sam), recordConnections);
  });
});

async function reconnects(vic: Page, sam: Page): Promise<void> {
  const tile = streams(vic).getByRole('listitem');
  let key = '';
  await test.step('Vic watches Sam’s share, and Sam sees Vic watching', async () => {
    await expect(liveMark(vic, 'Sam', 'screen')).toBeVisible({ timeout: MEDIA_TIMEOUT });
    await stage(vic).getByRole('button', { name: 'Watch Sam’s screen' }).click();
    await samPlays(vic);
    key = (await tile.getAttribute('data-video')) ?? '';
    await expect(voicePanel(sam).locator('.audience')).toContainText('Vic', {
      timeout: MEDIA_TIMEOUT,
    });
  });
  await test.step('Vic’s own full reconnect keeps the share watched, and it plays on', async () => {
    await reconnect(vic, 'lost');
    await expect(tile).toHaveCount(1);
    await expect(tile).toHaveAttribute('data-video', key);
    await samPlays(vic);
  });
  // LiveKit may report Sam's new session in place of the old one, without his leaving:
  // the old share goes as he joins again, which is no deliberate stop.
  await test.step('Sam’s full reconnect keeps Vic watching, without pressing LIVE', async () => {
    await sharerReconnects(vic, sam, 'lost');
    await expect(tile).toHaveAttribute('data-video', key);
  });
  // Asked to leave and join again, Sam leaves first: Vic's tile waits for the picture.
  await test.step('Sam leaving and joining again keeps Vic watching, the tile waiting', async () => {
    const away = await watchAway(vic);
    await sharerReconnects(vic, sam, 'asked');
    await expect(tile).toHaveAttribute('data-video', key);
    expect(await away()).toBe(true);
  });
}

/** Sam reconnects; Vic still watches his share, playing again, and Sam sees Vic watching. */
async function sharerReconnects(vic: Page, sam: Page, how: 'lost' | 'asked'): Promise<void> {
  await reconnect(sam, how);
  await expect(voicePanel(sam)).toContainText('You are sharing your screen', {
    timeout: MEDIA_TIMEOUT,
  });
  await expect(streams(vic).getByRole('listitem')).toHaveCount(1);
  await samPlays(vic);
  await expect(voicePanel(sam).locator('.audience')).toContainText('Vic', {
    timeout: MEDIA_TIMEOUT,
  });
}

/** Watches for a stream tile on `page` waiting for its member; resolves whether one did. */
async function watchAway(page: Page): Promise<() => Promise<boolean>> {
  await page.evaluate(() => {
    const seen = { away: false };
    Object.assign(window, { awaySeen: seen });
    new MutationObserver(() => {
      seen.away ||= document.querySelector('.stream-tile[data-away="true"]') !== null;
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-away'] });
  });
  return () =>
    page.evaluate(() => (window as unknown as { awaySeen: { away: boolean } }).awaySeen.away);
}
