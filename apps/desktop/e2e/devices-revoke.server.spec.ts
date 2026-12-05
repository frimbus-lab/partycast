// Signing out one of two linked app profiles, against a real partycast-server (ADR 0031,
// chat.md §11), through the screens a person uses: from the person's own list in User
// Settings → Devices, and by a moderator in Server settings → Members. Each time the
// signed-out profile says so (`device_revoked`) and the other keeps working.
// `mise run test:desktop-server` starts the server.

import { expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import { messages } from './chat-scrolling';
import {
  COMMUNITY,
  expectConnected,
  expectStanding,
  join,
  linkAsGuest,
  openDevices,
  openLinked,
  startLinking,
} from './device-screens';
import { invite } from './server-process';
import { answerDialogs, openChannel, removeProfile, temporaryProfile, withApp } from './support';

const CONFIRM = 0;
const SIGNED_OUT = 'This device was signed out of this server.';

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

/**
 * Joins as `nickname` on a new profile opened with `invitation`, links a second profile
 * named "Laptop" from User Settings → Devices, and runs `act` with both open.
 */
async function withLinkedPair(
  { invitation, nickname }: { invitation: string; nickname: string },
  act: (desk: Page, laptop: Page) => Promise<void>,
): Promise<void> {
  const laptopProfile = await profile();
  await withApp(
    await profile(),
    async (desk, deskApp) => {
      await answerDialogs(deskApp, CONFIRM);
      await join(desk, nickname);
      await openDevices(desk);
      const code = await startLinking(desk);
      await withApp(laptopProfile, async (laptop, laptopApp) => {
        await answerDialogs(laptopApp, CONFIRM);
        await linkAsGuest(laptop, code, 'Laptop');
        await openLinked(laptop, COMMUNITY);
        await expect(desk.getByText('Laptop is linked.')).toBeVisible({ timeout: 30_000 });
        await act(desk, laptop);
      });
    },
    [appLink(invitation)],
  );
}

test('the person signs a linked device out from their own list, and keeps the other', async () => {
  test.setTimeout(180_000);
  const { owner } = await freshAttempt();
  await withLinkedPair({ invitation: owner, nickname: 'Ana' }, async (desk, laptop) => {
    // User Settings → Devices is still open from linking.
    const laptopRow = desk
      .getByRole('list', { name: 'Devices' })
      .locator(':scope > li')
      .filter({ hasText: 'Laptop' });
    await laptopRow.getByRole('button', { name: 'Sign out Laptop' }).click();
    await expect(desk.getByText('Laptop is signed out of every server.')).toBeVisible({
      timeout: 15_000,
    });
    await expect(laptop.getByText(SIGNED_OUT)).toBeVisible({ timeout: 15_000 });

    // The desk keeps its membership: the server lists it signed in, and it stays connected.
    await expectStanding(desk, { device: 'Laptop', server: COMMUNITY, expected: 'Signed out' });
    await expectStanding(desk, { device: 'This device', server: COMMUNITY, expected: 'Signed in' });
    await desk.keyboard.press('Escape');
    await expectConnected(desk, COMMUNITY);
  });
});

/** Dora, a moderator, signs Bia's laptop out in Server settings → Members. */
async function moderatorRevokes(dora: Page): Promise<void> {
  await dora.getByRole('button', { name: 'Server options' }).click();
  await dora.getByRole('menuitem', { name: 'Server settings' }).click();
  const settings = dora.getByRole('dialog', { name: 'Server settings' });
  await settings.getByRole('tab', { name: 'Members' }).click();
  await settings.getByRole('button', { name: 'Options for Bia' }).click();
  await dora.getByRole('menuitem', { name: 'Devices of Bia' }).click();
  const dialog = dora.getByRole('dialog', { name: 'Bia’s devices' });
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Revoke Laptop of Bia' }).click();
  const question = dora.getByRole('alertdialog', { name: 'Revoke Laptop?' });
  await question.getByRole('button', { name: 'Revoke' }).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  // Focus goes to Done as the revoked row goes, and back to Bia's ⋯ as the list closes.
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused();
  await dora.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings.getByRole('button', { name: 'Options for Bia' })).toBeFocused();
  await dora.keyboard.press('Escape');
  await expect(settings).toBeHidden();
}

test('a moderator signs out one of a member’s linked devices, and the other keeps working', async () => {
  test.setTimeout(240_000);
  const { owner, member } = await freshAttempt();
  // The owner joins first, so the server has its owner; Dora is the moderator who acts.
  await withApp(await profile(), (page) => join(page, 'Ana'), [appLink(owner)]);
  await withLinkedPair({ invitation: member, nickname: 'Bia' }, async (desk, laptop) => {
    await withApp(
      await profile(),
      async (dora) => {
        await join(dora, 'Dora');
        await moderatorRevokes(dora);
        await expect(laptop.getByText(SIGNED_OUT)).toBeVisible({ timeout: 15_000 });

        // Bia's desk still posts, and Dora reads it.
        await desk.keyboard.press('Escape');
        await expect(desk.getByRole('dialog')).toHaveCount(0);
        await openChannel(desk, 'general');
        const composer = desk.getByRole('textbox', { name: 'Message #general' });
        await composer.fill('Still here on my desk');
        await composer.press('Enter');
        await openChannel(dora, 'general');
        await expect(messages(dora)).toContainText('Still here on my desk', { timeout: 15_000 });
      },
      [appLink(invite('moderator'))],
    );
  });
});
