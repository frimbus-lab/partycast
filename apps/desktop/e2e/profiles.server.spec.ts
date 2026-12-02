// Profiles against a real partycast-server (ADR 0011): the default nickname and picture
// set in the User Settings go to a server on joining, the other members see the picture,
// and a server can have a nickname of its own. `mise run test:desktop-server` starts the
// server and passes the invitations.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import {
  answerDialogs,
  pickFile,
  picturePath,
  removeProfile,
  temporaryProfile,
  withApp,
} from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const memberInvitation = process.env.PARTYCAST_E2E_MEMBER_INVITATION ?? '';
const COMMUNITY = 'Desktop end-to-end test';
const JOIN = 0;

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

const members = (page: Page) => page.getByRole('complementary', { name: /Members/ });

/** The pictures shown in the member list, once each has loaded, by pixel width. */
const memberPictures = (page: Page) =>
  members(page)
    .locator('img.chip--picture')
    .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth));

/** Sets the default nickname and picture in My Profile, then closes the User Settings. */
async function setDefaults(page: Page, app: ElectronApplication, picture: string) {
  await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Comma');
  const settings = page.getByRole('dialog');
  await settings.getByLabel('Default nickname').fill('Ana');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings.getByRole('status')).toHaveText('Saved.');
  await pickFile(app, picture);
  await settings.getByRole('button', { name: 'Choose a picture…' }).click();
  await expect(settings.getByRole('img', { name: 'Profile picture' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
}

/** What to fill in when joining; a field left out uses the default. */
interface Fields {
  readonly nickname?: string;
  readonly picture?: string;
}

/** Joins with a pasted link, which the user confirms in the native question. */
async function joinWithLink(page: Page, app: ElectronApplication, link: string, fields: Fields) {
  await answerDialogs(app, JOIN);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Invitation link').fill(link);
  await page.getByRole('button', { name: 'Continue' }).click();
  const nickname = page.getByLabel('Your nickname');
  if (fields.nickname) {
    await nickname.fill(fields.nickname);
  } else {
    // Left empty, it uses the default, shown in its place.
    await expect(nickname).toHaveAttribute('placeholder', 'Ana');
  }
  if (fields.picture) {
    await pickFile(app, fields.picture);
    await page.getByRole('button', { name: 'Choose a picture…' }).click();
    await expect(page.getByRole('button', { name: 'Use my default picture' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('heading', { level: 1, name: COMMUNITY })).toBeVisible();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
}

/** Gives the server a nickname of its own from its menu. */
async function renameOnServer(page: Page, nickname: string) {
  await page.getByRole('button', { name: 'Server options' }).click();
  await page.getByRole('menuitem', { name: 'Your profile here…' }).click();
  const dialog = page.getByRole('dialog', { name: `Your profile on ${COMMUNITY}` });
  await expect(dialog.getByText('Your default nickname, Ana.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Set a nickname for this server' }).click();
  // Which fields are the server's own is a setting, stored by the main process.
  await dialog.getByLabel('Nickname on this server').fill(nickname);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Saved.');
  await dialog.getByRole('button', { name: 'Done' }).click();
}

test('a new server gets the default, field by field, and members see the pictures', async () => {
  test.setTimeout(120_000);
  const [ownerProfile = '', friendProfile = ''] = profiles;
  const picture = picturePath('alpha.png');
  await withApp(ownerProfile, async (owner, ownerApp) => {
    await setDefaults(owner, ownerApp, picture);
    await joinWithLink(owner, ownerApp, ownerInvitation, {});
    await expect(members(owner)).toContainText('Ana (you)');
    await expect.poll(() => memberPictures(owner), { timeout: 15_000 }).toEqual([512]);
    await withApp(friendProfile, async (friend, friendApp) => {
      const own = picturePath('one-pixel.png');
      await joinWithLink(friend, friendApp, memberInvitation, { nickname: 'Caio', picture: own });
      // Ana's default picture, and the one Caio chose for this server.
      await expect.poll(() => memberPictures(friend), { timeout: 15_000 }).toEqual([512, 512]);
      await renameOnServer(owner, 'Ana R');
      await expect(members(friend)).toContainText('Ana R');
    });
  });
});
