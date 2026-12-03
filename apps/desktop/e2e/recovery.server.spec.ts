// Recovery links against a real partycast-server (ADR 0034, chat.md §12). Bia has two
// devices: an app profile and a device the test plays, linked through the relay
// (rest-device.ts). Ana, the owner, makes a recovery link for her in the app, which warns
// that Bia's devices were active today; a fresh profile opens it and becomes Bia; Bia's
// other devices are signed out, and her app says so; the link is refused a second time;
// the list of links and the audit log show what happened. Then the host makes a link for
// a lone owner with the command line, and a fresh profile opens it as an app link.
// `mise run test:desktop-server` starts the server.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { linkDevice } from './rest-device';
import { hostRecoveryLink } from './server-process';
import { answerDialogs, removeProfile, temporaryProfile, withApp } from './support';

const COMMUNITY = 'Desktop end-to-end test';
const CONFIRM = 0;

const profiles: string[] = [];

test.afterEach(async () => {
  await Promise.all(profiles.splice(0).map(removeProfile));
});

const appLink = (link: string) => link.replace(/^http:/, 'partycast:');

async function profile(): Promise<string> {
  const made = await temporaryProfile();
  profiles.push(made);
  return made;
}

/** Joins with the invitation the app was opened with, and waits to be connected. */
async function join(page: Page, nickname: string): Promise<void> {
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('heading', { level: 1, name: COMMUNITY })).toBeVisible();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
}

/** Opens Server settings at `section`. */
async function openSettings(page: Page, section: string) {
  await page.getByRole('button', { name: 'Server options' }).click();
  await page.getByRole('menuitem', { name: 'Server settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Server settings' });
  await settings.getByRole('tab', { name: section }).click();
  return settings;
}

/** Ana makes a recovery link for Bia, after the dialog's warning; resolves the link. */
async function makeLink(page: Page): Promise<string> {
  const settings = await openSettings(page, 'Members');
  await settings.getByRole('button', { name: 'Options for Bia' }).click();
  await page.getByRole('menuitem', { name: 'Create a recovery link for Bia' }).click();
  const dialog = page.getByRole('dialog', { name: 'Recovery link for Bia' });
  await expect(dialog.getByText('Active today', { exact: true })).toHaveCount(2);
  await expect(dialog.getByRole('alert')).toContainText('would not have been online today');
  await dialog.getByRole('checkbox', { name: /I am talking to Bia/ }).check();
  await dialog.getByRole('button', { name: 'Create recovery link' }).click();
  const link = await dialog.getByLabel('Recovery link').inputValue();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(
    settings.getByRole('button', { name: 'Revoke the recovery link for Bia' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  return link;
}

/** Opens `link` on a fresh profile's add screen and recovers, answering the native question. */
async function recover(page: Page, app: ElectronApplication, link: string): Promise<void> {
  await page.getByLabel('Invitation link').fill(link);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: COMMUNITY })).toBeVisible();
  await page.getByLabel('Name this device').fill('New laptop');
  await answerDialogs(app, CONFIRM);
  await page.getByRole('button', { name: 'Recover membership' }).click();
}

test('an admin’s recovery link gives a member back on a new device', async () => {
  test.setTimeout(240_000);
  const { owner, member } = await freshAttempt();
  const [bia, ana, fresh] = [await profile(), await profile(), await profile()];
  await withApp(
    bia,
    async (biaPage, biaApp) => {
      await join(biaPage, 'Bia');
      await answerDialogs(biaApp, CONFIRM);
      const phone = await linkDevice(biaPage, 'Old phone');
      await withApp(
        ana,
        async (anaPage) => {
          await join(anaPage, 'Ana');
          const link = await makeLink(anaPage);
          await withApp(fresh, async (page, app) => {
            await recover(page, app, link);
            await expect(page.getByRole('heading', { name: 'Welcome back, Bia' })).toBeVisible();
            await page.getByRole('button', { name: `Open ${COMMUNITY}` }).click();
            await expect(page.getByRole('status').first()).toHaveText('Connected', {
              timeout: 15_000,
            });
            // Bia's other devices are signed out, and her app says so.
            await expect(
              biaPage.getByText('This device was signed out of this server.'),
            ).toBeVisible({ timeout: 15_000 });
            expect(await phone.signIn()).toMatchObject({ status: 403, error: 'device_revoked' });
            // A link works once.
            await page.getByRole('button', { name: 'Add a server' }).click();
            await page.getByLabel('Invitation link').fill(link);
            await page.getByRole('button', { name: 'Continue' }).click();
            await page.getByRole('button', { name: 'Recover membership' }).click();
            await expect(page.getByText(/^This recovery link no longer works\./)).toBeVisible();
          });
          await showsWhatHappened(anaPage);
        },
        [appLink(owner)],
      );
    },
    [appLink(member)],
  );
});

/** The link is no longer listed, and the audit log has the link made and used. */
async function showsWhatHappened(page: Page): Promise<void> {
  const settings = await openSettings(page, 'Members');
  await expect(settings.getByText('No recovery link can be used now.')).toBeVisible();
  await settings.getByRole('tab', { name: 'Audit log' }).click();
  await expect(settings.getByText('Ana created a recovery link for Bia')).toBeVisible();
  await expect(
    settings.getByText('Bia recovered their membership with a recovery link'),
  ).toBeVisible();
}

test('the host’s recovery link gives a lone owner back, opened as an app link', async () => {
  test.setTimeout(120_000);
  const { owner } = await freshAttempt();
  const [ana, fresh] = [await profile(), await profile()];
  await withApp(ana, (page) => join(page, 'Ana'), [appLink(owner)]);
  // The first member of a fresh server: Ana.
  const link = hostRecoveryLink(1);
  await withApp(
    fresh,
    async (page, app) => {
      // The app's first screen: a cold start, then the server's discovery, which may take
      // longer than an assertion's default 5 seconds on a loaded machine.
      await expect(page.getByText('Recover your membership of')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('heading', { name: COMMUNITY })).toBeVisible();
      await answerDialogs(app, CONFIRM);
      await page.getByRole('button', { name: 'Recover membership' }).click();
      await expect(page.getByRole('heading', { name: 'Welcome back, Ana' })).toBeVisible();
      await page.getByRole('button', { name: `Open ${COMMUNITY}` }).click();
      await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
    },
    [appLink(link)],
  );
});
