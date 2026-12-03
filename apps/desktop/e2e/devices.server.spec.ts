// A person's devices against a real partycast-server (chat.md §11, ADR 0031). The owner
// joins in the app; two more devices of theirs live in the test process (rest-device.ts),
// linked by the app through the server's pairing relay and enrolled with the device
// invitations it made (joining §5). The app lists all three across the bridge; one
// renames itself and the app's list follows its `devicesUpdated`; the app revokes the
// other after its native dialog; then the remaining one signs the app's device out, and
// the app stops reconnecting and says so. `mise run test:desktop-server` starts the server.

import { expect, type Page, test } from '@playwright/test';

import type { DeviceList } from '../src/shared/linked-devices';
import { freshAttempt } from './attempt';
import { linkDevice } from './rest-device';
import { answerDialogs, askedDialogs, removeProfile, temporaryProfile, withApp } from './support';

const COMMUNITY = 'Desktop end-to-end test';
const CONFIRM = 0;

let invitation = '';
let profile = '';

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt());
  profile = await temporaryProfile();
});

test.afterAll(async () => {
  await removeProfile(profile);
});

const list = (page: Page) => page.evaluate(() => window.partycast.devices.list());

/** Counts the bridge's device-change signals, from now on. */
async function countChanges(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const counter = { changes: 0 };
    Object.assign(window, { deviceChanges: counter });
    window.partycast.devices.onChange(() => {
      counter.changes += 1;
    });
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { deviceChanges: { changes: number } }).deviceChanges.changes,
    );
}

const others = (devices: DeviceList) => devices.devices.filter((device) => !device.current);

test('lists, renames and revokes devices, and a revoked device stops', async () => {
  test.setTimeout(120_000);
  const appLink = invitation.replace(/^http:/, 'partycast:');
  await withApp(
    profile,
    async (page, app) => {
      await page.getByLabel('Your nickname').fill('Ana');
      await page.getByRole('button', { name: 'Join server' }).click();
      await expect(page.getByRole('heading', { level: 1, name: COMMUNITY })).toBeVisible();
      await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });

      // The app's comparison and step-up dialogs are answered yes.
      await answerDialogs(app, CONFIRM);
      const phone = await linkDevice(page, 'Old phone');
      const tablet = await linkDevice(page, 'Tablet');
      expect((await askedDialogs(app)).join('\n')).toContain(tablet.linked.digits);
      expect((await phone.signIn()).status).toBe(200);
      const before = await list(page);
      expect(before.devices[0]).toMatchObject({ current: true });
      expect(before.devices[0]?.servers).toEqual([
        expect.objectContaining({ name: COMMUNITY, standing: 'enrolled' }),
      ]);
      expect(others(before)).toHaveLength(2);

      // The phone renames itself: the app hears devicesUpdated and its list follows.
      const changes = await countChanges(page);
      expect(
        await phone.change({ action: 'renameDevice', keyId: phone.keyId, label: 'Phone' }),
      ).toBe(200);
      await expect.poll(changes).toBeGreaterThan(0);
      await expect
        .poll(async () => others(await list(page)).map((d) => d.label))
        .toContain('Phone');

      // The app revokes the tablet after the native dialog; the tablet is refused at once.
      await answerDialogs(app, CONFIRM);
      const target = others(await list(page)).find((device) => device.label !== 'Phone');
      const revoked = await page.evaluate(
        (ref) => window.partycast.devices.revoke(ref),
        target?.ref ?? '',
      );
      expect(revoked).toMatchObject({ outcome: 'done', servers: [{ outcome: 'done' }] });
      expect((await askedDialogs(app))[0]).toContain(COMMUNITY);
      expect(await tablet.signIn()).toMatchObject({ status: 403, error: 'device_revoked' });
      expect(others(await list(page)).map((d) => d.label)).toEqual(['Phone']);

      // The phone signs the app's device out: 4009, and the app says so and stays put.
      const own = (await phone.devices()).find((device) => !device.current);
      expect(await phone.change({ action: 'revokeDevice', keyId: own?.id ?? 0 })).toBe(204);
      await expect(page.getByText('This device was signed out of this server.')).toBeVisible({
        timeout: 15_000,
      });
      await expect
        .poll(async () => (await list(page)).devices[0]?.servers[0]?.standing)
        .toBe('revoked');
    },
    [appLink],
  );
});
