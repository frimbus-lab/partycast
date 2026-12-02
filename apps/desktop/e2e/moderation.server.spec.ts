// Membership and moderation against a real partycast-server (chat.md §1 and §9): a
// nickname someone already has keeps the join form open; the owner kicks a member, whose
// app says so at once; and bans one, whose key cannot join again until the ban is lifted
// in the Bans section. `mise run test:desktop-server` starts the server and passes the
// invitations.

import { randomBytes } from 'node:crypto';

import { expect, type Locator, type Page, test } from '@playwright/test';

import { joinAsMember } from './rest-member';
import { answerDialogs, removeProfile, temporaryProfile, withApp } from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const memberInvitation = process.env.PARTYCAST_E2E_MEMBER_INVITATION ?? '';
const COMMUNITY = 'Desktop end-to-end test';
const JOIN = 0;
const CANCEL = 1;

let profiles: string[] = [];

test.beforeAll(async () => {
  for (const invitation of [ownerInvitation, memberInvitation]) {
    expect(invitation, 'run `mise run test:desktop-server`, which creates invitations').toMatch(
      /^http:\/\/localhost:\d+\/i\//,
    );
  }
  profiles = [await temporaryProfile(), await temporaryProfile()];
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

async function expectConnected(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: COMMUNITY })).toBeVisible();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
}

/** Joins with a pasted link, as `nickname`, after the native question. */
async function startJoining(page: Page, link: string, nickname: string): Promise<void> {
  await page.getByLabel('Invitation link').fill(link);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: 'Join server' }).click();
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Server options' }).click();
  await page.getByRole('menuitem', { name: 'Server settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Server settings' });
  await settings.getByRole('tab', { name: 'Members' }).click();
  return settings;
}

/** Kicks or bans `name` from their row's menu in the settings, confirming the question. */
async function remove(settings: Locator, name: string, removal: 'Kick' | 'Ban') {
  await settings.getByRole('button', { name: `Options for ${name}` }).click();
  await settings
    .page()
    .getByRole('menuitem', { name: `${removal} ${name}` })
    .click();
  const question = settings.page().getByRole('alertdialog', { name: `${removal} ${name}?` });
  await question.getByRole('button', { name: removal }).click();
  return question;
}

const members = (page: Page) => page.getByRole('complementary', { name: /Members/ });

test('a taken nickname, a kick, and a ban lifted again', async () => {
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
      await withApp(friendProfile, async (friend, friendApp) => {
        await answerDialogs(friendApp, JOIN);
        await startJoining(friend, memberInvitation, ' ANA ');
        // The join form says so at the field; a keyring banner may be an alert too.
        await expect(
          friend.getByRole('alert').filter({ hasText: 'already uses that nickname' }),
        ).toHaveText('Someone on this server already uses that nickname. Pick another one.');
        await friend.getByLabel('Your nickname').fill('Caio');
        await friend.getByRole('button', { name: 'Join server' }).click();
        await expectConnected(friend);
        await expect(members(owner)).toContainText('Caio');

        const settings = await openSettings(owner);
        const question = await remove(settings, 'Caio', 'Kick');
        // The question closes once the server has removed Caio, and their row goes.
        await expect(question).toBeHidden();
        await expect(settings).not.toContainText('Caio');
        await expect(members(owner)).not.toContainText('Caio');
        await expect(friend.getByText(/A moderator removed you from this server/)).toBeVisible();
        await expect(friend.getByRole('button', { name: 'Forget this server' })).toBeVisible();
        await settings.getByRole('button', { name: 'Close settings' }).click();
      });
      await banAndLift(owner);
    },
    [appLink],
  );
});

/** A member who joined over the API is banned, refused, unbanned and joins again. */
async function banAndLift(owner: Page): Promise<void> {
  const seed = randomBytes(32);
  await joinAsMember(memberInvitation, 'Dora', seed);
  await expect(members(owner)).toContainText('Dora');
  const settings = await openSettings(owner);
  await remove(settings, 'Dora', 'Ban');
  await expect(members(owner)).not.toContainText('Dora');
  await expect(joinAsMember(memberInvitation, 'Dora', seed)).rejects.toThrow(/answered 403/);
  await settings.getByRole('tab', { name: 'Bans' }).click();
  await settings.getByRole('button', { name: 'Lift the ban on Dora' }).click();
  await expect(settings.getByText('Nobody is banned.')).toBeVisible();
  await settings.getByRole('tab', { name: 'Audit log' }).click();
  await expect(settings.getByRole('list')).toContainText('Ana lifted the ban on Dora');
  await expect(settings.getByRole('list')).toContainText('Ana kicked Caio');
  await joinAsMember(memberInvitation, 'Dora', seed);
  await expect(members(owner)).toContainText('Dora');
}
