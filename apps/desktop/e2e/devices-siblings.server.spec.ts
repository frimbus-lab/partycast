// Linked devices keeping each other up to date (ADR 0032), against two real servers: a
// first profile joins the script's server and links a second through its relay; the
// second quits; the first joins another server, confirms adding its other devices, and
// its sealed invitation waits in the first server's inbox. When the second comes back,
// it reads its inbox there and becomes a member of the other server, without being linked
// again, and the first learns its key there.
// `mise run test:desktop-server` starts the first server and builds the second's binary.

import { expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { type SecondServer, startSecondServer } from './second-server';
import { answerDialogs, askedDialogs, removeProfile, temporaryProfile, withApp } from './support';

const COMMUNITY = 'Desktop end-to-end test';
const SECOND = 'Second end-to-end server';
const CONFIRM = 0;

let invitation = '';
let second: SecondServer | undefined;
const profiles: string[] = [];

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt());
  second = await startSecondServer(SECOND);
  profiles.push(await temporaryProfile(), await temporaryProfile());
});

test.afterAll(async () => {
  await second?.stop();
  await Promise.all(profiles.map(removeProfile));
});

const phase = (page: Page) =>
  page.evaluate(async () => (await window.partycast.linking.state())?.phase);
const serverNames = (page: Page) =>
  page.evaluate(async () => (await window.partycast.servers.list()).map((s) => s.name));
const undelivered = (page: Page) =>
  page.evaluate(async () =>
    (await window.partycast.devices.notices()).filter((n) => n.kind === 'undelivered'),
  );
/** Where the device named `label` stands on each server, as `page`'s device list says. */
const standings = (page: Page, label: string) =>
  page.evaluate(async (label) => {
    const { devices } = await window.partycast.devices.list();
    const device = devices.find((d) => d.label === label);
    return device?.servers.map((s) => [s.name, s.standing]) ?? [];
  }, label);

/** Links `guest` to `host` through the first server's relay; the guest is "Laptop". */
async function linkThem(host: Page, guest: Page) {
  const started = await host.evaluate(() => window.partycast.linking.start());
  const code = started.outcome === 'started' ? started.invite.code : '';
  const joined = await guest.evaluate(
    (text) => window.partycast.linking.join(text, 'Laptop'),
    code,
  );
  expect(joined).toMatchObject({ outcome: 'connecting' });
  await expect.poll(() => phase(guest), { timeout: 30_000 }).toBe('done');
  await expect.poll(() => phase(host), { timeout: 30_000 }).toBe('done');
}

test('a linked device joins a server its sibling joined while it was offline', async () => {
  test.setTimeout(240_000);
  const appLink = invitation.replace(/^http:/, 'partycast:');
  const secondLink = second?.invite('member', 1) ?? '';
  const [hostProfile = '', guestProfile = ''] = profiles;
  await withApp(
    hostProfile,
    async (host, hostApp) => {
      await host.getByLabel('Your nickname').fill('Ana');
      await host.getByRole('button', { name: 'Join server' }).click();
      await expect(host.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
      await answerDialogs(hostApp, CONFIRM);
      await withApp(guestProfile, async (guest, guestApp) => {
        await answerDialogs(guestApp, CONFIRM);
        await linkThem(host, guest);
      });

      // The laptop is closed. This device joins another server and adds its devices.
      const joined = await host.evaluate(
        (link) => window.partycast.servers.join(link, 'Ana'),
        secondLink,
      );
      expect(joined).toMatchObject({ ok: true, value: { server: { name: SECOND } } });
      await expect
        .poll(async () => (await askedDialogs(hostApp)).join('\n'), { timeout: 15_000 })
        .toContain(`Add your other devices to “${SECOND}” too?`);
      expect((await askedDialogs(hostApp)).join('\n')).toContain('Devices: “Laptop”');
      await expect.poll(() => undelivered(host), { timeout: 30_000 }).toEqual([]);

      // The laptop comes back: it reads its inbox on the first server and joins the second.
      await withApp(guestProfile, async (guest) => {
        await expect
          .poll(() => serverNames(guest), { timeout: 60_000 })
          .toEqual([COMMUNITY, SECOND]);
        await expect
          .poll(() => standings(host, 'Laptop'), { timeout: 60_000 })
          .toEqual([
            [COMMUNITY, 'enrolled'],
            [SECOND, 'enrolled'],
          ]);
      });
    },
    [appLink],
  );
});
