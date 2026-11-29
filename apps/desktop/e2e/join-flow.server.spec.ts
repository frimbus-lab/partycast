// The Phase 2 promise against a real partycast-server: from an invitation link to the
// server view, typing only a nickname. `mise run test:desktop-server` starts the server
// and passes two invitations of its own (an owner's and a reusable member's), so this
// file does not compete with server.spec.ts for the first one.

import { expect, type Page, test } from '@playwright/test';

import { answerDialogs, askedDialogs, removeProfile, temporaryProfile, withApp } from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_UI_INVITATION ?? '';
const memberInvitation = process.env.PARTYCAST_E2E_MEMBER_INVITATION ?? '';
const COMMUNITY = 'Desktop end-to-end test';
const JOIN = 0;

test.describe.configure({ mode: 'serial' });

let owner: string;

test.beforeAll(async () => {
  for (const invitation of [ownerInvitation, memberInvitation]) {
    expect(invitation, 'run `mise run test:desktop-server`, which creates invitations').toMatch(
      /^http:\/\/localhost:\d+\/i\//,
    );
  }
  owner = await temporaryProfile();
});

test.afterAll(async () => {
  await removeProfile(owner);
});

/** The server view: the community's name as the page heading, and the connection state. */
async function expectConnected(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: COMMUNITY })).toBeVisible();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
}

test('joins from a deep link by typing only a nickname', async () => {
  const appLink = ownerInvitation.replace(/^http:/, 'partycast:');
  await withApp(
    owner,
    async (page, app) => {
      await answerDialogs(app, 1);
      await expect(page.getByRole('heading', { name: COMMUNITY })).toBeVisible();
      await page.getByLabel('Your nickname').fill('Bia');
      await page.getByRole('button', { name: 'Join server' }).click();
      await expectConnected(page);
      await expect(page.getByRole('complementary', { name: /Members/ })).toContainText('Bia (you)');
      await expect(page.getByRole('button', { name: 'general' })).toBeVisible();
      // The operating system delivered the link, so no confirmation was needed.
      expect(await askedDialogs(app)).toEqual([]);
    },
    [appLink],
  );
});

test('reconnects to the joined server after a restart, without asking anything', async () => {
  await withApp(owner, async (page, app) => {
    await answerDialogs(app, 1);
    await expectConnected(page);
    await expect(
      page.getByRole('navigation', { name: 'Servers' }).getByRole('button', { name: COMMUNITY }),
    ).toHaveAttribute('aria-current', 'page');
    expect(await askedDialogs(app)).toEqual([]);
  });
});

test('joins a pasted link on another profile once the user confirms', async () => {
  const member = await temporaryProfile();
  try {
    await withApp(member, async (page, app) => {
      await answerDialogs(app, JOIN);
      await page.getByLabel('Invitation link').fill(memberInvitation);
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByLabel('Your nickname').fill('Caio');
      await page.getByRole('button', { name: 'Join server' }).click();
      await expectConnected(page);
      const members = page.getByRole('complementary', { name: /Members/ });
      await expect(members).toContainText('Caio (you)');
      await expect(members).toContainText('Bia');
      const [question] = await askedDialogs(app);
      expect(question).toContain(memberInvitation.split('/i/')[0]);
    });
  } finally {
    await removeProfile(member);
  }
});
