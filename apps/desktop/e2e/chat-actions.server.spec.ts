// Message actions between three app profiles on a real partycast-server: an owner (Ana),
// a member (Bia) and a moderator (Mo). Edits, deletions (one's own and a moderator's)
// and the placeholders they leave, reactions (the quick one too), screen-reader
// announcements, replies with and without a mention, drafts, the quick switcher, and system
// notifications, with Electron's Notification stubbed in Ana's main process. `mise run
// test:desktop-server` starts the server and passes the invitations.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import type { Notification } from 'electron';

import { channelButton, messages } from './chat-scrolling';
import { joinAsMember } from './rest-member';
import { answerDialogs, openChannel, removeProfile, temporaryProfile, withApp } from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const memberInvitation = process.env.PARTYCAST_E2E_MEMBER_INVITATION ?? '';
const origin = ownerInvitation.split('/i/')[0] ?? '';

let profiles: string[] = [];

test.beforeAll(async () => {
  for (const invitation of [ownerInvitation, memberInvitation]) {
    expect(invitation, 'run `mise run test:desktop-server`, which creates invitations').toMatch(
      /^http:\/\/localhost:\d+\/i\//,
    );
  }
  profiles = await Promise.all([temporaryProfile(), temporaryProfile(), temporaryProfile()]);
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

const appLink = (link: string) => link.replace(/^http:/, 'partycast:');
const composer = (page: Page, channel = 'general') =>
  page.getByRole('textbox', { name: `Message #${channel}` });
/** The message whose own text (not a reply preview in it) contains `text`. */
const row = (page: Page, text: string) =>
  messages(page)
    .getByRole('article')
    .filter({ has: page.locator('.message__content', { hasText: text }) });

/** The muted rows deleted messages leave. */
const placeholders = (page: Page) => messages(page).locator('.message--deleted');
/** The live region that reads out arriving messages. */
const announcements = (page: Page) => page.getByRole('log', { name: 'New messages' });

/**
 * Waits until the sender's own copy of `text` is confirmed: the server's id has replaced
 * the pending copy, so the message can be edited. Another member seeing it does not mean
 * the sender's app has heard back yet.
 */
async function confirmed(page: Page, text: string): Promise<void> {
  await expect(row(page, text)).toHaveAttribute('data-key', /^message-\d+$/);
}

async function join(page: Page, app: ElectronApplication, nickname: string): Promise<void> {
  await answerDialogs(app, 1);
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await openChannel(page, 'general');
}

async function say(page: Page, text: string, channel = 'general'): Promise<void> {
  await composer(page, channel).fill(text);
  await composer(page, channel).press('Enter');
}

/** Writes `text` and a mention of `name` chosen from the suggestions, and sends it. */
async function mention(page: Page, text: string, name: string, channel = 'general') {
  await composer(page, channel).fill(`${text} @${name.slice(0, 2).toLowerCase()}`);
  await page.getByRole('option', { name }).click();
  await composer(page, channel).press('Enter');
}

/** Clicks a button of a message's toolbar, which shows on hover. */
async function tool(page: Page, text: string, name: string): Promise<void> {
  const message = row(page, text);
  await message.hover();
  await message.getByRole('toolbar').getByRole('button', { name, exact: true }).click();
}

/** As the owner: a second channel and a moderator invitation. The token stays in the renderer. */
function prepareServer(page: Page) {
  return page.evaluate(async (origin) => {
    const session = await window.partycast.servers.signIn(origin);
    if (!session.ok) {
      throw new Error(session.reason);
    }
    const headers = {
      authorization: `Bearer ${session.value.token}`,
      'content-type': 'application/json',
    };
    const post = (path: string, body: unknown) =>
      fetch(`${origin}/api/v1${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    await post('/channels', { name: 'random', kind: 'text' });
    const invitation = await (await post('/invitations', { role: 'moderator' })).json();
    const channels = await (await fetch(`${origin}/api/v1/channels`, { headers })).json();
    const general = channels.find((channel: { name: string }) => channel.name === 'general');
    return { link: invitation.link as string, general: general.id as number };
  }, origin);
}

/** Records the notifications and badge counts Ana's main process would show. */
async function stubNotifications(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, Notification }) => {
    const shown: Notification[] = [];
    const badges: number[] = [];
    Object.assign(globalThis, { shownNotifications: shown, badgeCounts: badges });
    Notification.isSupported = () => true;
    Notification.prototype.show = function show(this: Notification) {
      shown.push(this);
    };
    electronApp.setBadgeCount = (count?: number) => {
      badges.push(count ?? 0);
      return true;
    };
  });
}

function shownNotifications(app: ElectronApplication) {
  return app.evaluate(() =>
    ((globalThis as { shownNotifications?: Notification[] }).shownNotifications ?? []).map(
      (notification) => ({ title: notification.title, body: notification.body }),
    ),
  );
}

function lastBadge(app: ElectronApplication) {
  return app.evaluate(() => (globalThis as { badgeCounts?: number[] }).badgeCounts?.at(-1));
}

/** Whether the renderer reads its window as focused; set from the page, as xvfb has no focus. */
function setFocused(page: Page, focused: boolean) {
  return page.evaluate((focused) => {
    document.hasFocus = () => focused;
    window.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
  }, focused);
}

test('members edit, delete, react, reply and get notified', async () => {
  test.setTimeout(240_000);
  const [ownerProfile = '', memberProfile = '', moderatorProfile = ''] = profiles;
  await withApp(
    ownerProfile,
    async (ana, anaApp) => {
      await stubNotifications(anaApp);
      await join(ana, anaApp, 'Ana');
      const { link, general } = await prepareServer(ana);
      await withApp(
        memberProfile,
        async (bia, biaApp) => {
          await join(bia, biaApp, 'Bia');
          await withApp(
            moderatorProfile,
            async (mo, moApp) => {
              await join(mo, moApp, 'Mo');
              await editAndDelete(ana, bia);
              await moderatorDeletes({ ana, bia, mo });
            },
            [appLink(link)],
          );
          await reactions(ana, bia);
          await replies({ ana, bia, anaApp });
          await drafts(bia);
          await notifications({ ana, bia, anaApp, general });
          await quickSwitcher(ana);
        },
        [appLink(memberInvitation)],
      );
    },
    [appLink(ownerInvitation)],
  );
});

async function editAndDelete(ana: Page, bia: Page): Promise<void> {
  await test.step('Bia edits her last message with Up, then deletes it; Ana sees both', async () => {
    await say(bia, 'first draft');
    await expect(row(ana, 'first draft')).toBeVisible();
    await confirmed(bia, 'first draft');
    await composer(bia).press('ArrowUp');
    const editor = bia.getByRole('textbox', { name: 'Edit message' });
    await expect(editor).toHaveValue('first draft');
    await editor.fill('second draft');
    await editor.press('Enter');
    await expect(composer(bia)).toBeFocused();
    await expect(row(ana, 'second draft')).toContainText('(edited)');
    await expect(row(ana, 'first draft')).toHaveCount(0);
    await tool(bia, 'second draft', 'Delete');
    const dialog = bia.getByRole('alertdialog', { name: 'Delete this message?' });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(row(bia, 'second draft')).toHaveCount(0);
    await expect(row(ana, 'second draft')).toHaveCount(0);
    for (const page of [ana, bia]) {
      await expect(placeholders(page)).toHaveText(['Message deleted']);
    }
  });
}

async function moderatorDeletes(pages: { ana: Page; bia: Page; mo: Page }): Promise<void> {
  await test.step('a moderator deletes a member’s message', async () => {
    const { ana, bia, mo } = pages;
    await say(bia, 'please remove me');
    const message = row(mo, 'please remove me');
    await expect(message).toBeVisible();
    await message.hover();
    await expect(message.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    await tool(mo, 'please remove me', 'Delete');
    const dialog = mo.getByRole('alertdialog', { name: 'Delete Bia’s message?' });
    await dialog.getByRole('button', { name: 'Delete' }).click();
    for (const page of [ana, bia, mo]) {
      await expect(row(page, 'please remove me')).toHaveCount(0);
    }
    for (const page of [ana, bia]) {
      await expect(placeholders(page)).toHaveCount(2);
    }
  });
}

async function reactions(ana: Page, bia: Page): Promise<void> {
  await test.step('reactions toggle on both sides, the quick one in one click', async () => {
    await say(ana, 'react to this');
    await expect(row(bia, 'react to this')).toBeVisible();
    await expect(announcements(bia)).toContainText('Ana: react to this');
    await tool(bia, 'react to this', 'React with 💜');
    const heart = row(ana, 'react to this').getByRole('button', { name: /^💜/ });
    await expect(heart).toHaveAccessibleName('💜: 1 reaction');
    await tool(bia, 'react to this', 'Add reaction');
    await bia
      .getByRole('dialog', { name: 'Add a reaction' })
      .getByRole('button', { name: '🎉' })
      .click();
    const anaChip = row(ana, 'react to this').getByRole('button', { name: /^🎉/ });
    await expect(anaChip).toHaveAccessibleName('🎉: 1 reaction');
    await anaChip.click();
    await expect(anaChip).toHaveAccessibleName('🎉: 2 reactions, including yours');
    const biaChip = row(bia, 'react to this').getByRole('button', { name: /^🎉/ });
    await expect(biaChip).toHaveAccessibleName('🎉: 2 reactions, including yours');
    await biaChip.click();
    await expect(anaChip).toHaveAccessibleName('🎉: you reacted');
    await expect(biaChip).toHaveAccessibleName('🎉: 1 reaction');
    await tool(bia, 'react to this', 'React with 🎉');
    await expect(anaChip).toHaveAccessibleName('🎉: 2 reactions, including yours');
  });
}

interface Pair {
  readonly ana: Page;
  readonly bia: Page;
  readonly anaApp: ElectronApplication;
}

async function replies({ ana, bia, anaApp }: Pair): Promise<void> {
  await test.step('a reply that mentions Ana raises her badge; one that does not, does not', async () => {
    await channelButton(ana, 'random').click();
    await tool(bia, 'react to this', 'Reply');
    await expect(bia.locator('.reply-bar')).toContainText('Replying to Ana');
    await expect(bia.getByRole('button', { name: 'Mention' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await say(bia, 'replying with a mention');
    await expect(channelButton(ana, 'general')).toHaveAccessibleName('general, unread, 1 mention');
    await expect.poll(() => lastBadge(anaApp)).toBe(1);
    await setFocused(ana, true);
    await channelButton(ana, 'general').click();
    await expect(row(ana, 'replying with a mention')).toBeVisible();
    await channelButton(ana, 'random').click();
    await expect(channelButton(ana, 'general')).toHaveAccessibleName('general');
    await expect.poll(() => lastBadge(anaApp)).toBe(0);
    await tool(bia, 'react to this', 'Reply');
    await bia.getByRole('button', { name: 'Mention' }).click();
    await say(bia, 'replying quietly');
    await expect(channelButton(ana, 'general')).toHaveAccessibleName('general, unread');
    expect(await lastBadge(anaApp)).toBe(0);
  });
}

async function drafts(bia: Page): Promise<void> {
  await test.step('a draft survives a channel switch', async () => {
    await composer(bia).fill('unfinished thought');
    await channelButton(bia, 'random').click();
    await expect(composer(bia, 'random')).toHaveValue('');
    await channelButton(bia, 'general').click();
    await expect(composer(bia)).toHaveValue('unfinished thought');
    await composer(bia).fill('');
  });
}

interface Notified extends Pair {
  readonly general: number;
}

async function notifications({ ana, bia, anaApp, general }: Notified): Promise<void> {
  await test.step('notifies a mention while the window is in the background, never a silent one or the viewed channel', async () => {
    const seeder = await joinAsMember(memberInvitation, 'Seed');
    await channelButton(ana, 'general').click();
    await setFocused(ana, true);
    const before = (await shownNotifications(anaApp)).length;
    await mention(bia, 'seen while you look', 'Ana');
    await expect(row(ana, 'seen while you look')).toBeVisible();
    await setFocused(ana, false);
    const anaId = (await seeder.members()).find((member) => member.nickname === 'Ana')?.id;
    await seeder.send(general, { content: `quiet <@${anaId}> news`, silent: true });
    await expect(row(ana, 'news')).toBeVisible();
    await channelButton(bia, 'random').click();
    await mention(bia, 'over here', 'Ana', 'random');
    // The realtime stream delivers messages in order, and each notification request
    // reaches the main process in that order: when the one for this last message is the
    // only new one, the two before it raised none.
    await expect.poll(async () => (await shownNotifications(anaApp)).length).toBe(before + 1);
    const [latest] = (await shownNotifications(anaApp)).slice(-1);
    expect(latest?.title).toBe('#random · Desktop end-to-end test');
    expect(latest?.body).toBe('Bia: over here @Ana');
    await anaApp.evaluate(() =>
      (globalThis as { shownNotifications?: Notification[] }).shownNotifications
        ?.at(-1)
        ?.emit('click'),
    );
    await expect(ana.getByRole('heading', { name: 'random', level: 2 })).toBeVisible();
    await expect(ana.locator('.message--highlight')).toContainText('over here @Ana');
  });
}

async function quickSwitcher(ana: Page): Promise<void> {
  await test.step('the quick switcher jumps to a channel', async () => {
    await ana.keyboard.press('ControlOrMeta+K');
    const field = ana.getByRole('combobox', { name: 'Channel or server' });
    await expect(field).toBeFocused();
    await field.fill('gen');
    await field.press('Enter');
    await expect(ana.getByRole('heading', { name: 'general', level: 2 })).toBeVisible();
    await expect(ana.getByRole('dialog')).toHaveCount(0);
  });
}
