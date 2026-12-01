// Administering a real partycast-server from the app, as its owner: creating a channel,
// inviting a friend with a copied link that they join with, and promoting them, with the
// friend's app following every change live. `mise run test:desktop-server` starts the
// server and passes the invitations.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { answerDialogs, removeProfile, temporaryProfile, withApp } from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const COMMUNITY = 'Desktop end-to-end test';
const JOIN = 0;
const CANCEL = 1;

let profiles: string[] = [];

test.beforeAll(async () => {
  expect(ownerInvitation, 'run `mise run test:desktop-server`, which creates invitations').toMatch(
    /^http:\/\/localhost:\d+\/i\//,
  );
  profiles = [await temporaryProfile(), await temporaryProfile()];
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

async function expectConnected(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: COMMUNITY })).toBeVisible();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
}

const channels = (page: Page) => page.getByRole('navigation', { name: 'Text channels' });

/** Creates a channel from the "+" beside the channels; the app opens it. */
async function createChannel(page: Page, name: string): Promise<void> {
  await channels(page).getByRole('button', { name: 'Create channel' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create a text channel' });
  await dialog.getByLabel('Channel name').fill(name);
  await dialog.getByRole('button', { name: 'Create channel' }).click();
  await expect(dialog).toBeHidden();
  await expect(channels(page).getByRole('button', { name })).toHaveAttribute(
    'aria-current',
    'page',
  );
}

/**
 * Creates a member invitation that needs no approval, so the friend sees every channel
 * at once (ADR 0024), and copies it; returns the clipboard.
 */
async function inviteAndCopy(page: Page, app: ElectronApplication): Promise<string> {
  await page.getByRole('button', { name: 'Server options' }).click();
  await page.getByRole('menuitem', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog', { name: `Invite people to ${COMMUNITY}` });
  await dialog.getByRole('switch', { name: 'Needs approval' }).uncheck();
  await dialog.getByRole('button', { name: 'Create link' }).click();
  const link = await dialog.getByLabel('Invitation link').inputValue();
  await dialog.getByRole('button', { name: 'Copy' }).click();
  await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(copied).toBe(link);
  await dialog.getByRole('button', { name: 'Done' }).click();
  return copied;
}

/** Joins with a pasted link, which the user confirms in the native question. */
async function joinWithLink(page: Page, app: ElectronApplication, link: string): Promise<void> {
  await answerDialogs(app, JOIN);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Invitation link').fill(link);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Your nickname').fill('Caio');
  await page.getByRole('button', { name: 'Join server' }).click();
  await expectConnected(page);
}

/** Makes Caio an admin from the server settings. */
async function promote(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Server options' }).click();
  await page.getByRole('menuitem', { name: 'Server settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Server settings' });
  await settings.getByRole('tab', { name: 'Members' }).click();
  await settings.getByLabel('Role of Caio').selectOption({ label: 'Admin' });
  await settings.getByRole('button', { name: 'Make Caio Admin' }).click();
  await expect(settings.getByLabel('Role of Caio')).toHaveValue('admin');
  await settings.getByRole('tab', { name: 'Audit log' }).click();
  await expect(settings.getByRole('list')).toContainText('Ana made Caio Admin');
  await settings.getByRole('button', { name: 'Close settings' }).click();
}

test('the owner creates a channel, invites a friend and promotes them', async () => {
  test.setTimeout(120_000);
  const [ownerProfile = '', friendProfile = ''] = profiles;
  await withApp(
    ownerProfile,
    async (owner, ownerApp) => {
      await answerDialogs(ownerApp, CANCEL);
      await owner.getByLabel('Your nickname').fill('Ana');
      await owner.getByRole('button', { name: 'Join server' }).click();
      await expectConnected(owner);
      await createChannel(owner, 'clips');
      const link = await inviteAndCopy(owner, ownerApp);
      await withApp(friendProfile, async (friend, friendApp) => {
        await joinWithLink(friend, friendApp, link);
        await expect(channels(friend).getByRole('button', { name: 'clips' })).toBeVisible();
        await expect(channels(friend).getByRole('button', { name: 'Create channel' })).toBeHidden();
        await createChannel(owner, 'replays');
        await expect(channels(friend).getByRole('button', { name: 'replays' })).toBeVisible();
        await promote(owner);
        await expect(friend.locator('.me__role')).toHaveText('Admin');
        await expect(
          channels(friend).getByRole('button', { name: 'Create channel' }),
        ).toBeVisible();
      });
    },
    [ownerInvitation.replace(/^http:/, 'partycast:')],
  );
});
