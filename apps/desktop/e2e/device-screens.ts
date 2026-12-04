// The screens a person goes through with linked devices, for the end-to-end tests against
// real servers: joining, adding a server, the server rail, User Settings → Devices, and
// linking a second app profile from there to the first-run "Link to an existing device".
// Each step waits on what the person would see, never on time passing.

import { expect, type Locator, type Page } from '@playwright/test';

export const COMMUNITY = 'Desktop end-to-end test';

/** Joins with the invitation the app was opened with, and waits to be connected. */
export async function join(page: Page, nickname: string): Promise<void> {
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: 'Join server' }).click();
  await expectConnected(page, COMMUNITY);
}

/** The server named `name` is open, and connected. */
export async function expectConnected(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
}

/** The rail's button for the server named `name`. */
export const inRail = (page: Page, name: string): Locator =>
  page.getByRole('navigation', { name: 'Servers' }).getByRole('button', { name, exact: true });

/**
 * Adds a server from the rail by pasting its invitation link, as Ana. The app asks
 * natively before it follows a pasted link: the test must answer its dialogs.
 */
export async function addServer(page: Page, server: { link: string; name: string }) {
  await page.getByRole('button', { name: 'Add a server' }).click();
  await page.getByLabel('Invitation link').fill(server.link);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Your nickname').fill('Ana');
  await page.getByRole('button', { name: 'Join server' }).click();
  await expectConnected(page, server.name);
  await expect(inRail(page, server.name)).toBeVisible();
}

/** Opens User Settings at Devices; resolves the list. */
export async function openDevices(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'User Settings' }).click();
  await page.getByRole('tab', { name: 'Devices' }).click();
  return page.getByRole('list', { name: 'Devices' });
}

/** Where the device named `device` stands on each server, in the open Devices list. */
export const standings = (page: Page, device: string): Locator =>
  page.getByRole('list', { name: `Servers of ${device}` });

/**
 * Waits until the open Devices list shows `expected` in the line of server `server` of
 * device `device`. The list loads when the tab opens and when the main process says it
 * changed; a server coming back need not change anything there, so the person opens the tab
 * again, as this does.
 */
export async function expectStanding(
  page: Page,
  { device, server, expected }: { device: string; server: string; expected: string | RegExp },
): Promise<void> {
  const line = standings(page, device).getByRole('listitem').filter({ hasText: server });
  await expect(async () => {
    await page.getByRole('tab', { name: 'My Profile' }).click();
    await page.getByRole('tab', { name: 'Devices' }).click();
    await expect(line).toContainText(expected, { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}

/** The code the host shows once Link a device is chosen in its open Devices list. */
export async function startLinking(host: Page): Promise<string> {
  await host.getByRole('button', { name: 'Link a device' }).click();
  await expect(host.getByRole('img', { name: 'QR code of the linking link' })).toBeVisible();
  const code = (await host.locator('.link-invite__code dd').textContent()) ?? '';
  expect(code).toContain('@');
  return code;
}

/**
 * On a profile at first run: Link to an existing device, typing `code` and naming the device
 * `label`, up to the screen that offers to open the app. Both apps' dialogs must be answered.
 */
export async function linkAsGuest(guest: Page, code: string, label: string): Promise<void> {
  await guest.getByRole('button', { name: 'Link to an existing device' }).click();
  await guest.getByLabel('Code or link').fill(code);
  await guest.getByLabel('Name this device').fill(label);
  await guest.getByRole('button', { name: 'Connect' }).click();
  await expect(guest.getByRole('button', { name: 'Open PartyCast' })).toBeVisible({
    timeout: 60_000,
  });
}

/** Opens the app on a guest just linked, at the server named `name`. */
export async function openLinked(guest: Page, name: string): Promise<void> {
  await guest.getByRole('button', { name: 'Open PartyCast' }).click();
  await expectConnected(guest, name);
}
