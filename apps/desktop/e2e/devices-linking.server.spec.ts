// Linking a second app profile to a first through a real partycast-server's pairing
// relay (ADR 0030): the first joins in the app; the second, at first run with no server,
// joins the pairing with the short code the first shows. Both answer their native
// dialogs (the relay question, the digits, the step-up), see the same six digits, and
// end with the server joined and both devices in each one's list.
// `mise run test:desktop-server` starts the server.

import { expect, type Page, test } from '@playwright/test';

import type { LinkingState } from '../src/shared/device-linking';
import { freshAttempt } from './attempt';
import { answerDialogs, askedDialogs, removeProfile, temporaryProfile, withApp } from './support';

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

const phase = (page: Page) =>
  page.evaluate(async () => (await window.partycast.linking.state())?.phase);
const labels = (page: Page) =>
  page.evaluate(async () =>
    (await window.partycast.devices.list()).devices.map((device) => device.label),
  );
const digitsIn = (dialogs: string[]) => dialogs.join('\n').match(/\d{3} \d{3}/)?.[0];

test('links a new profile to a member through the relay', async () => {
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
      const started = await host.evaluate(() => window.partycast.linking.start());
      expect(started).toMatchObject({ outcome: 'started', invite: { relay: { name: COMMUNITY } } });
      const code = started.outcome === 'started' ? started.invite.code : '';

      await withApp(guestProfile, async (guest, guestApp) => {
        await answerDialogs(guestApp, CONFIRM);
        const states: LinkingState[] = [];
        await guest.exposeFunction('linkingChanged', (state: LinkingState) => states.push(state));
        await guest.evaluate(() =>
          window.partycast.linking.onChange((state) =>
            (window as unknown as { linkingChanged(s: unknown): void }).linkingChanged(state),
          ),
        );
        const joined = await guest.evaluate(
          (text) => window.partycast.linking.join(text, 'Laptop'),
          code,
        );
        expect(joined).toMatchObject({ outcome: 'connecting', relay: { name: COMMUNITY } });
        await expect.poll(() => phase(guest), { timeout: 30_000 }).toBe('done');
        await expect.poll(() => phase(host), { timeout: 30_000 }).toBe('done');

        // The same digits on both screens, and the step-up named the new device.
        const hostDialogs = await askedDialogs(hostApp);
        const guestDialogs = await askedDialogs(guestApp);
        expect(digitsIn(hostDialogs)).toBeDefined();
        expect(digitsIn(guestDialogs)).toBe(digitsIn(hostDialogs));
        expect(hostDialogs.join('\n')).toContain('“Laptop”');
        expect(states.map((state) => state.phase)).toContain('enrolling');
        expect(states.at(-1)?.servers).toEqual([
          { origin: new URL(invitation).origin, name: COMMUNITY, status: 'joined' },
        ]);

        // Both devices in each one's list; the new device joined the server.
        const servers = await guest.evaluate(() => window.partycast.servers.list());
        expect(servers.map((server) => server.name)).toEqual([COMMUNITY]);
        await expect.poll(() => labels(host)).toEqual([null, 'Laptop']);
        await expect.poll(() => labels(guest)).toEqual(['Laptop', null]);
      });
    },
    [appLink],
  );
});
