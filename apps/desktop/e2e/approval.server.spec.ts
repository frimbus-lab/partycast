// New members against a real partycast-server (ADR 0023): the owner invites a friend
// with a link that needs approval; the friend sees only the welcome channel until the
// owner approves them from the notice in the sidebar, and then every channel, live.
// `mise run test:desktop-server` starts the server and passes the invitations.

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

/** Creates an invitation with the defaults, which need approval, and returns its link. */
async function inviteWithApproval(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Server options' }).click();
  await page.getByRole('menuitem', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog', { name: `Invite people to ${COMMUNITY}` });
  await expect(dialog.getByRole('checkbox', { name: 'Needs approval' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Create link' }).click();
  const link = await dialog.getByLabel('Invitation link').inputValue();
  await dialog.getByRole('button', { name: 'Done' }).click();
  return link;
}

async function joinAs(page: Page, app: ElectronApplication, link: string): Promise<void> {
  await answerDialogs(app, JOIN);
  await page.getByLabel('Invitation link').fill(link);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Your nickname').fill('Nina');
  await page.getByRole('button', { name: 'Join server' }).click();
  await expectConnected(page);
}

test('a new member sees only the welcome channel until approved', async () => {
  test.setTimeout(150_000);
  const [ownerProfile = '', friendProfile = ''] = profiles;
  const appLink = ownerInvitation.replace(/^http:/, 'partycast:');
  await withApp(
    ownerProfile,
    async (owner, ownerApp) => {
      await answerDialogs(ownerApp, CANCEL);
      await owner.getByLabel('Your nickname').fill('Ana');
      await owner.getByRole('button', { name: 'Join server' }).click();
      await expectConnected(owner);
      await expect(channels(owner).getByRole('button', { name: 'general' })).toBeVisible();
      const link = await inviteWithApproval(owner);
      await withApp(friendProfile, async (friend, friendApp) => {
        await joinAs(friend, friendApp, link);
        await expect(channels(friend).getByRole('button', { name: 'welcome' })).toBeVisible();
        await expect(channels(friend).getByRole('button', { name: 'general' })).toBeHidden();
        await expect(friend.getByText(/you see only this channel/)).toBeVisible();
        await owner.getByRole('button', { name: 'Review' }).click();
        const settings = owner.getByRole('dialog', { name: 'Server settings' });
        await settings.getByRole('button', { name: 'Approve Nina' }).click();
        await expect(settings.getByRole('region', { name: 'Waiting for approval' })).toBeHidden();
        await expect(channels(friend).getByRole('button', { name: 'general' })).toBeVisible({
          timeout: 20_000,
        });
        await expect(friend.locator('.me__role')).toHaveText('Member');
      });
    },
    [appLink],
  );
});
