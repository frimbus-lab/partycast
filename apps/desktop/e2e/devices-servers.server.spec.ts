// A person's servers across two linked app profiles, against three real servers (ADR 0030,
// 0032), through the screens they use. The desk is on the script's server and on a second
// one, which its host then stops. The laptop links from the first-run screen: it joins the
// first server at once, and both screens say the stopped one follows later. Once that server
// is back, the desk invites the laptop to it from User Settings → Devices, and the laptop
// joins it without linking again. Then the laptop joins a third server, and the desk, still
// open, joins it too. `mise run test:desktop-server` starts the first server and builds the
// others' binary.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import {
  addServer,
  COMMUNITY,
  expectStanding,
  inRail,
  join,
  linkAsGuest,
  openDevices,
  openLinked,
  standings,
  startLinking,
} from './device-screens';
import { type SecondServer, startSecondServer } from './second-server';
import { answerDialogs, askedDialogs, removeProfile, temporaryProfile, withApp } from './support';

const SECOND = 'Second end-to-end server';
const THIRD = 'Third end-to-end server';
const CONFIRM = 0;

let invitation = '';
let second: SecondServer | undefined;
let third: SecondServer | undefined;
const profiles: string[] = [];

test.beforeAll(async () => {
  ({ owner: invitation } = await freshAttempt());
  second = await startSecondServer(SECOND);
  third = await startSecondServer(THIRD);
  profiles.push(await temporaryProfile(), await temporaryProfile());
});

test.afterAll(async () => {
  await Promise.all([second?.stop(), third?.stop()]);
  await Promise.all(profiles.map(removeProfile));
});

/** The servers a linking screen lists, each with what it says of it. */
const linkedServers = (page: Page) => page.getByRole('list', { name: 'Your servers' });

/** Links the laptop while the second server is stopped; both screens say it follows later. */
async function linkWhileStopped(desk: Page, laptop: Page): Promise<void> {
  const code = await startLinking(desk);
  await linkAsGuest(laptop, code, 'Laptop');
  await expect(laptop.getByText('This device is linked to')).toBeVisible();
  const guestLines = linkedServers(laptop).getByRole('listitem');
  await expect(guestLines.filter({ hasText: COMMUNITY })).toContainText('Joined');
  await expect(guestLines.filter({ hasText: SECOND })).toContainText('it follows later');
  await expect(desk.getByText('Laptop is linked.')).toBeVisible({ timeout: 30_000 });
  const hostLines = linkedServers(desk).getByRole('listitem');
  await expect(hostLines.filter({ hasText: SECOND })).toContainText('Could not be reached');
  await openLinked(laptop, COMMUNITY);
  await expect(inRail(laptop, SECOND)).toHaveCount(0);
}

/** Once the second server is back, the desk invites the laptop there from Devices. */
async function inviteOnceBack(desk: Page, deskApp: ElectronApplication, laptop: Page) {
  await expectStanding(desk, { device: 'Laptop', server: SECOND, expected: 'Not told yet' });
  const line = standings(desk, 'Laptop').getByRole('listitem').filter({ hasText: SECOND });
  await line.getByRole('button', { name: `Invite to ${SECOND}` }).click();
  await expect(line.getByRole('status')).toHaveText(/^Invitations sent\./);
  expect((await askedDialogs(deskApp)).join('\n')).toContain(
    `Add your other devices to “${SECOND}” too?`,
  );
  await expect(inRail(laptop, SECOND)).toBeVisible({ timeout: 60_000 });
  await expectStanding(desk, { device: 'Laptop', server: SECOND, expected: 'Signed in' });
}

test('a device linked while a server is stopped joins it once it is back, and shares a third', async () => {
  test.setTimeout(300_000);
  const appLink = invitation.replace(/^http:/, 'partycast:');
  const [deskProfile = '', laptopProfile = ''] = profiles;
  await withApp(
    deskProfile,
    async (desk, deskApp) => {
      await answerDialogs(deskApp, CONFIRM);
      await join(desk, 'Ana');
      await addServer(desk, { link: second?.invite('member', 1) ?? '', name: SECOND });
      await second?.halt();
      const deskList = await openDevices(desk);
      await withApp(laptopProfile, async (laptop, laptopApp) => {
        await answerDialogs(laptopApp, CONFIRM);
        await linkWhileStopped(desk, laptop);
        await expect(deskList.locator(':scope > li')).toHaveCount(2, { timeout: 15_000 });
        await expectStanding(desk, { device: 'Laptop', server: SECOND, expected: /reached/ });

        await second?.resume();
        await inviteOnceBack(desk, deskApp, laptop);

        // The laptop joins a third server and adds its other devices; the desk follows.
        await addServer(laptop, { link: third?.invite('member', 1) ?? '', name: THIRD });
        await expect
          .poll(async () => (await askedDialogs(laptopApp)).join('\n'), { timeout: 15_000 })
          .toContain(`Add your other devices to “${THIRD}” too?`);
        await desk.keyboard.press('Escape');
        await expect(inRail(desk, THIRD)).toBeVisible({ timeout: 60_000 });
        await expect(inRail(desk, SECOND)).toBeVisible();
      });
    },
    [appLink],
  );
});
