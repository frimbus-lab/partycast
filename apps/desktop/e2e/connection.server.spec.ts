// The connection to a real partycast-server that crashes and comes back. A blip shows
// nothing at all; a longer outage shows a calm banner only after the grace period, never
// moves the messages, and never notifies or opens a dialog; messages written meanwhile
// wait visibly and are delivered once, in order, when the server is back. `mise run
// test:desktop-server` starts the server and says how to restart it.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { BACKOFF_CAP_MS } from '../src/renderer/connection/backoff';
import {
  banner,
  bannersSeen,
  interruptions,
  recordBanners,
  recordInterruptions,
} from './connection-support';
import { joinAsMember, type RestMember } from './rest-member';
import { crash, restart, restartable, stopRestarted } from './server-process';
import { openChannel, removeProfile, temporaryProfile, withApp } from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const memberInvitation = process.env.PARTYCAST_E2E_MEMBER_INVITATION ?? '';
const NAME = 'Desktop end-to-end test';
/** The banner waits this long before showing anything (connection/notice.ts). */
const GRACE_MS = 3_000;
/**
 * How long reconnecting may take once the server is back: the attempt counter starts over
 * only after a stable connection (STABLE_AFTER_MS), so the blip and the failed attempts of
 * the outage can leave the next one up to a full backoff away, then connecting and `ready`.
 */
const RECONNECT_MS = BACKOFF_CAP_MS + 10_000;

let profile: string;

test.beforeAll(async () => {
  expect(restartable, 'run `mise run test:desktop-server`, which can restart the server').toBe(
    true,
  );
  profile = await temporaryProfile();
});

test.afterAll(async () => {
  stopRestarted();
  await removeProfile(profile);
});

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message #general' });

async function join(page: Page, app: ElectronApplication): Promise<void> {
  await page.getByLabel('Your nickname').fill('Ana');
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await openChannel(page, 'general');
  await recordBanners(page);
  await recordInterruptions(app);
}

/** The network panel's reconnection count, as it changes. */
function reconnections(page: Page) {
  return page
    .getByRole('dialog', { name: `Connection to ${NAME}` })
    .locator('.network-panel__fact', { hasText: 'Reconnections' })
    .locator('dd');
}

test('a crash and restart: quiet blips, a calm outage, and queued messages delivered once', async () => {
  test.setTimeout(150_000);
  const witness = await joinAsMember(memberInvitation, 'Bia');
  await withApp(
    profile,
    async (page, app) => {
      await join(page, app);
      await blip(page);
      await outage(page, witness);
      expect(await interruptions(app)).toEqual([]);
    },
    [ownerInvitation.replace(/^http:/, 'partycast:')],
  );
});

async function blip(page: Page): Promise<void> {
  await test.step('a server restart of a moment shows nothing', async () => {
    await page.getByRole('button', { name: 'Connected Connection details' }).click();
    await expect(reconnections(page)).toHaveText('0');
    await crash();
    await restart();
    await expect(reconnections(page)).toHaveText('1', { timeout: 10_000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(GRACE_MS);
    expect(await bannersSeen(page)).toEqual([]);
    await expect(page.getByRole('status').first()).toHaveText('Connected');
  });
}

async function outage(page: Page, witness: RestMember): Promise<void> {
  // The message list, or the empty channel's welcome: whatever the banner floats over.
  const scroller = page.locator('.connection-host > :last-child');
  const before = await scroller.boundingBox();
  await test.step('an outage stays quiet for the grace period, then says so', async () => {
    await crash();
    const lostAt = Date.now();
    await expect(banner(page)).toContainText(`Can’t reach ${NAME}.`, { timeout: 10_000 });
    expect(Date.now() - lostAt).toBeGreaterThanOrEqual(GRACE_MS - 100);
    await expect(page.getByRole('status').first()).toHaveText('Connection lost. Reconnecting…');
    expect(await scroller.boundingBox()).toEqual(before);
  });
  await test.step('messages written meanwhile wait, visibly', async () => {
    for (const text of ['written offline 1', 'written offline 2', 'written offline 3']) {
      await composer(page).fill(text);
      await composer(page).press('Enter');
    }
    await expect(page.locator('.message__status--queued')).toHaveCount(3);
  });
  await test.step('back: "Reconnected", then nothing, and each message delivered once, in order', async () => {
    await restart();
    await expect(banner(page)).toHaveText('Reconnected', { timeout: RECONNECT_MS });
    await expect(banner(page)).toHaveCount(0, { timeout: 5_000 });
    await expect(page.locator('.message--pending')).toHaveCount(0, { timeout: 10_000 });
    const general = (await witness.channels()).find((channel) => channel.name === 'general');
    const history = await witness.history(general?.id ?? 0);
    expect(
      history.map((message) => message.content).filter((text) => text.startsWith('written')),
    ).toEqual(['written offline 1', 'written offline 2', 'written offline 3']);
    expect(await scroller.boundingBox()).toEqual(before);
  });
}
