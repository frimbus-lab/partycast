// Server settings against a real partycast-server: a member's devices and recovery phrase
// (chat.md §11, §14), and the server password (joining.md §4). Bia has two devices, an app
// profile and a device the test plays, linked through the relay (rest-device.ts). Dora, a
// moderator, revokes Bia's played device, which is then refused; Ana, the owner, removes
// the phrase that device asked for. Then Ana sets a server password, a fresh profile joins
// with the server's address and that password after a wrong one, and once Ana removes it
// the address alone no longer gets anyone in. Wrong passwords tried again and again are
// refused for a while, however many the server allows first.
// `mise run test:desktop-server` starts it.

import { expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { linkDevice, type RestDevice } from './rest-device';
import { invite } from './server-process';
import { answerDialogs, askedDialogs, removeProfile, temporaryProfile, withApp } from './support';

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

/** Bia joins in the app and links a played device; `act` runs while her app is open. */
async function withBia(act: (phone: RestDevice) => Promise<void>, member: string): Promise<void> {
  await withApp(
    await profile(),
    async (page, app) => {
      await join(page, 'Bia');
      await answerDialogs(app, CONFIRM);
      await act(await linkDevice(page, 'Old phone'));
    },
    [appLink(member)],
  );
}

test('a moderator revokes one of a member’s two devices, which is then refused', async () => {
  test.setTimeout(180_000);
  const { owner, member } = await freshAttempt();
  // The owner joins first, so the server has its owner; Dora is the moderator who acts.
  await withApp(await profile(), (page) => join(page, 'Ana'), [appLink(owner)]);
  await withBia(async (phone) => {
    await withApp(
      await profile(),
      async (page) => {
        await join(page, 'Dora');
        const settings = await openSettings(page, 'Members');
        await settings.getByRole('button', { name: 'Options for Bia' }).click();
        await page.getByRole('menuitem', { name: 'Devices of Bia' }).click();
        const dialog = page.getByRole('dialog', { name: 'Bia’s devices' });
        await expect(dialog.getByRole('listitem')).toHaveCount(2);
        await dialog.getByRole('button', { name: 'Revoke Old phone of Bia' }).click();
        const question = page.getByRole('alertdialog', { name: 'Revoke Old phone?' });
        await expect(question).toContainText('Bia’s other devices stay signed in.');
        await question.getByRole('button', { name: 'Revoke' }).click();
        await expect(dialog.getByRole('listitem')).toHaveCount(1);
        expect(await phone.signIn()).toMatchObject({ status: 403, error: 'device_revoked' });
      },
      [appLink(invite('moderator'))],
    );
  }, member);
});

test('an admin removes a member’s recovery phrase, and the change it waited for', async () => {
  test.setTimeout(180_000);
  const { owner, member } = await freshAttempt();
  await withApp(
    await profile(),
    async (anaPage) => {
      await join(anaPage, 'Ana');
      await withBia(async (phone) => {
        expect([200, 202]).toContain(await phone.setRecovery());
        const settings = await openSettings(anaPage, 'Members');
        await settings.getByRole('button', { name: 'Options for Bia' }).click();
        await anaPage.getByRole('menuitem', { name: 'Remove Bia’s recovery phrase' }).click();
        const question = anaPage.getByRole('alertdialog', {
          name: 'Remove Bia’s recovery phrase?',
        });
        await expect(question).toContainText('the server answers the same either way');
        await question.getByRole('button', { name: 'Remove phrase' }).click();
        await expect(
          settings.getByText('Bia has no recovery phrase on this server now.'),
        ).toBeVisible();
        const recovery = await phone.recovery();
        expect([recovery.set, recovery.pending]).toEqual([false, undefined]);
        await settings.getByRole('tab', { name: 'Audit log' }).click();
        await expect(settings.getByText('Ana removed Bia’s recovery phrase')).toBeVisible();
      }, member);
    },
    [appLink(owner)],
  );
});

/** On a fresh profile: Add a server → by address, trusting the server in the native dialog. */
async function reachByAddress(page: Page, origin: string) {
  await page.getByRole('button', { name: 'Join with the server’s address' }).click();
  await page.getByLabel('Server address').fill(origin);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: COMMUNITY })).toBeVisible({ timeout: 15_000 });
}

/** Ana sets the password in Access; `members` people who join with it become members. */
async function setPassword(page: Page, password: string) {
  const settings = await openSettings(page, 'Access');
  await settings.getByLabel('New password').fill(password);
  await settings.getByRole('radio', { name: /^Members/ }).check();
  await settings.getByRole('button', { name: 'Set password' }).click();
  await expect(settings.getByRole('status')).toContainText('Password set.');
  await expect(settings.getByLabel('New password')).toHaveValue('');
  return settings;
}

test('a fresh profile joins with the server password, which stops working once removed', async () => {
  test.setTimeout(240_000);
  const { owner } = await freshAttempt();
  const origin = new URL(owner).origin;
  await withApp(
    await profile(),
    async (anaPage) => {
      await join(anaPage, 'Ana');
      const settings = await setPassword(anaPage, 'correct horse battery');
      await withApp(await profile(), async (page, app) => {
        await answerDialogs(app, CONFIRM);
        await reachByAddress(page, origin);
        expect((await askedDialogs(app)).join('\n')).toContain(`Trust ${COMMUNITY}?`);
        await page.getByLabel('Your nickname').fill('Caio');
        await page.getByLabel('Server password').fill('wrong horse battery');
        await page.getByRole('button', { name: 'Join server' }).click();
        await expect(
          page.getByRole('alert').filter({ hasText: 'That password is not right.' }),
        ).toBeVisible();
        await page.getByLabel('Server password').fill('correct horse battery');
        await page.getByRole('button', { name: 'Join server' }).click();
        await expect(page.getByRole('status').first()).toHaveText('Connected', {
          timeout: 15_000,
        });
      });
      await settings.getByRole('button', { name: 'Remove password' }).click();
      await anaPage
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Remove password' })
        .click();
      await expect(settings.getByText('No password is set.')).toBeVisible();
      await withApp(await profile(), async (page, app) => {
        await answerDialogs(app, CONFIRM);
        await reachByAddress(page, origin);
        await expect(page.getByText(/takes only invitations/)).toBeVisible();
        await expect(page.getByLabel('Server password')).toHaveCount(0);
      });
    },
    [appLink(owner)],
  );
});

test('wrong passwords from one address are refused for minutes once there were too many', async () => {
  test.setTimeout(240_000);
  const { owner } = await freshAttempt();
  await withApp(
    await profile(),
    async (anaPage) => {
      await join(anaPage, 'Ana');
      await setPassword(anaPage, 'correct horse battery');
      await withApp(await profile(), async (page, app) => {
        await answerDialogs(app, CONFIRM);
        await reachByAddress(page, new URL(owner).origin);
        await page.getByLabel('Your nickname').fill('Caio');
        // The password limit makes an address wait minutes; the sign-in limit, which a
        // quick run may meet first, only seconds, and the loop goes on through it.
        const limited = page.getByRole('alert').filter({
          hasText: /Too many attempts to join from your network\. Try again in \d+ minutes?\./,
        });
        await expect(async () => {
          await page.getByLabel('Server password').fill('wrong horse battery');
          await page.getByRole('button', { name: 'Join server' }).click();
          await expect(limited).toBeVisible({ timeout: 3_000 });
        }).toPass({ timeout: 180_000 });
      });
    },
    [appLink(owner)],
  );
});
