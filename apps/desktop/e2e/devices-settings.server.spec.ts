// Linking a second app profile to a first through the screens a person uses, against a
// real partycast-server (ADR 0030): the first joins, opens User Settings → Devices and
// chooses Link a device; the second, at first run, chooses "Link to an existing device"
// and types the short code the first shows. Native dialogs are answered yes on both. Both
// end with the server open and both devices in their Devices list.
// `mise run test:desktop-server` starts the server.

import { expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { answerDialogs, removeProfile, temporaryProfile, withApp } from './support';

const COMMUNITY = 'Desktop end-to-end test';
const CONFIRM = 0;

let invitation = '';
const profiles: string[] = [];

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt());
  profiles.push(await temporaryProfile(), await temporaryProfile());
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

/** Opens User Settings at Devices; resolves the list. */
async function devices(page: Page) {
  await page.getByRole('button', { name: 'User Settings' }).click();
  await page.getByRole('tab', { name: 'Devices' }).click();
  return page.getByRole('list', { name: 'Devices' });
}

test('links a new profile through User Settings and the first-run screen', async () => {
  test.setTimeout(180_000);
  const appLink = invitation.replace(/^http:/, 'partycast:');
  const [hostProfile = '', guestProfile = ''] = profiles;
  await withApp(
    hostProfile,
    async (host, hostApp) => {
      await host.getByLabel('Your nickname').fill('Ana');
      await host.getByRole('button', { name: 'Join server' }).click();
      await expect(host.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
      await answerDialogs(hostApp, CONFIRM);
      const hostList = await devices(host);
      await expect(hostList.locator(':scope > li')).toHaveCount(1);
      await host.getByRole('button', { name: 'Link a device' }).click();
      await expect(host.getByRole('img', { name: 'QR code of the linking link' })).toBeVisible();
      const code = (await host.locator('.link-invite__code dd').textContent()) ?? '';
      expect(code).toContain('@');

      await withApp(guestProfile, async (guest, guestApp) => {
        await answerDialogs(guestApp, CONFIRM);
        await guest.getByRole('button', { name: 'Link to an existing device' }).click();
        await guest.getByLabel('Code or link').fill(code);
        await guest.getByLabel('Name this device').fill('Laptop');
        await guest.getByRole('button', { name: 'Connect' }).click();
        await expect(guest.getByRole('button', { name: 'Open PartyCast' })).toBeVisible({
          timeout: 60_000,
        });
        await expect(host.getByText('Laptop is linked.')).toBeVisible({ timeout: 30_000 });
        await guest.getByRole('button', { name: 'Open PartyCast' }).click();
        await expect(guest.getByRole('heading', { name: COMMUNITY, level: 1 })).toBeVisible();

        const guestList = await devices(guest);
        await expect(guestList.locator(':scope > li')).toHaveCount(2);
        await expect(guestList.getByText('Laptop', { exact: true })).toBeVisible();
        await expect(guestList.getByText('(this device)')).toBeVisible();
        await expect(hostList.locator(':scope > li')).toHaveCount(2, { timeout: 15_000 });
        await expect(hostList.getByText('Laptop', { exact: true })).toBeVisible();
      });
    },
    [appLink],
  );
});
