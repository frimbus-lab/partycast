// Chat between two app profiles on a real partycast-server: formatted messages, typing,
// unread badges, history paging, a jump to a replied-to message, and mark-read. Seed
// members join through the API from the test process (rest-member.ts), so there is
// enough history without waiting out the per-member send limit. `mise run
// test:desktop-server` starts the server and passes the invitations.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import {
  channelButton,
  followsAndBrowses,
  messages,
  opensAtBottomAndLoadsOlder,
  opensAtUnread,
} from './chat-scrolling';
import { joinAsMember, type RestMember } from './rest-member';
import { answerDialogs, openChannel, removeProfile, temporaryProfile, withApp } from './support';

const ownerInvitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const memberInvitation = process.env.PARTYCAST_E2E_MEMBER_INVITATION ?? '';
const origin = ownerInvitation.split('/i/')[0] ?? '';
/** More than one page of history (50), from seed members with ten messages each. */
const SEED_MEMBERS = 6;
const SEEDED_PER_MEMBER = 10;

let profiles: string[] = [];

test.beforeAll(async () => {
  for (const invitation of [ownerInvitation, memberInvitation]) {
    expect(invitation, 'run `mise run test:desktop-server`, which creates invitations').toMatch(
      /^http:\/\/localhost:\d+\/i\//,
    );
  }
  profiles = [await temporaryProfile(), await temporaryProfile()];
});

test.afterAll(async () => {
  await Promise.all(profiles.map(removeProfile));
});

/** Joins from an app link (no confirmation needed) and waits for the server view. */
async function join(page: Page, app: ElectronApplication, nickname: string): Promise<void> {
  await answerDialogs(app, 1);
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
  await openChannel(page, 'general');
}

/**
 * As the owner, from the app's own session: a second channel and an invitation for the
 * seed members. The session token stays in the renderer.
 */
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
    const invitation = await (await post('/invitations', { role: 'member' })).json();
    const channels = await (await fetch(`${origin}/api/v1/channels`, { headers })).json();
    const general = channels.find((channel: { name: string }) => channel.name === 'general');
    return { link: invitation.link as string, general: general.id as number };
  }, origin);
}

/** Seed members post more than a page of history in #general, the last a reply to the first. */
async function seedHistory(link: string, general: number): Promise<RestMember> {
  const seeders = await Promise.all(
    Array.from({ length: SEED_MEMBERS }, (_, n) => joinAsMember(link, `Seed ${n + 1}`)),
  );
  const [first] = seeders;
  if (!first) {
    throw new Error('no seed member');
  }
  const original = await first.send(general, { content: 'the original message' });
  // Ten messages each, the burst one member may send at once: the first member's first
  // is the original, and the last member's last is the reply.
  for (const [index, seeder] of seeders.entries()) {
    const last = index === seeders.length - 1 ? SEEDED_PER_MEMBER - 1 : SEEDED_PER_MEMBER;
    for (let n = index === 0 ? 2 : 1; n <= last; n += 1) {
      await seeder.send(general, { content: `history ${index + 1}.${n}` });
    }
  }
  await seeders.at(-1)?.send(general, { content: 'a reply to the original', replyTo: original.id });
  return first;
}

test('two members chat, with history, replies, typing and unread state', async () => {
  test.setTimeout(180_000);
  const [ownerProfile = '', memberProfile = ''] = profiles;
  await withApp(
    ownerProfile,
    async (owner, ownerApp) => {
      await join(owner, ownerApp, 'Ana');
      const { link, general } = await prepareServer(owner);
      const seeder = await seedHistory(link, general);
      await withApp(
        memberProfile,
        async (member, memberApp) => {
          await join(member, memberApp, 'Bia');
          // A new member has read nothing, so #general opens at its first message.
          await opensAtUnread(member);
          await jumpToReply(member);
          await followsAndBrowses(owner, member);
          await opensAtBottomAndLoadsOlder(member);
          await formattedMessage({ owner, member, memberApp });
          await typingAndUnread({ owner, member, seeder, memberApp });
          await deletedMention(owner, seeder, general);
        },
        [memberInvitation.replace(/^http:/, 'partycast:')],
      );
    },
    [ownerInvitation.replace(/^http:/, 'partycast:')],
  );
});

async function jumpToReply(member: Page): Promise<void> {
  await test.step('jumps to a replied-to message that is not loaded, with around', async () => {
    // The present is the newest page only; the original is far older.
    await member.getByRole('button', { name: /^Jump to present/ }).click();
    await expect(messages(member).getByText('a reply to the original')).toBeInViewport();
    await expect(messages(member).getByText('the original message')).toHaveCount(1);
    await member
      .getByRole('button', { name: 'Jump to the replied-to message from Seed 1' })
      .click();
    const highlighted = member.locator('.message--highlight');
    await expect(highlighted).toContainText('the original message');
    await expect(highlighted).toBeInViewport();
    const aroundRequests = await member.evaluate(
      () =>
        performance
          .getEntriesByType('resource')
          .filter((entry) => /around=\d+&?/.test(entry.name) && !entry.name.includes('limit=1'))
          .length,
    );
    expect(aroundRequests).toBe(1);
  });
}

interface FormattedStep {
  readonly owner: Page;
  readonly member: Page;
  readonly memberApp: ElectronApplication;
}

async function formattedMessage({ owner, member, memberApp }: FormattedStep): Promise<void> {
  await test.step('shows a formatted message: bold, a spoiler and a link', async () => {
    await memberApp.evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { openedLinks: opened });
      shell.openExternal = async (url: string) => {
        opened.push(url);
      };
    });
    const composer = owner.getByRole('textbox', { name: 'Message #general' });
    await composer.fill('**Game night** is ||on Friday|| see https://example.com/schedule');
    await composer.press('Enter');
    await member.getByRole('button', { name: /^Jump to present/ }).click();
    const message = messages(member).locator('.message').last();
    await expect(message.locator('strong')).toHaveText('Game night');
    const spoiler = message.getByRole('button', {
      name: 'Spoiler, hidden. Activate to reveal it.',
    });
    await expect(spoiler).toHaveAttribute('aria-expanded', 'false');
    await spoiler.click();
    await expect(message.locator('.spoiler--revealed')).toHaveText('on Friday');
    await message.getByRole('link', { name: 'https://example.com/schedule' }).click();
    await expect
      .poll(() => memberApp.evaluate(() => (globalThis as { openedLinks?: string[] }).openedLinks))
      .toEqual(['https://example.com/schedule']);
    expect(member.url()).toMatch(/^app:\/\/renderer\//);
  });
}

interface UnreadStep {
  readonly owner: Page;
  readonly member: Page;
  readonly seeder: RestMember;
  readonly memberApp: ElectronApplication;
}

async function typingAndUnread({ owner, member, seeder, memberApp }: UnreadStep): Promise<void> {
  await test.step('shows who is typing', async () => {
    const composer = owner.getByRole('textbox', { name: 'Message #general' });
    // Typing frames go at most once every 3 seconds, so keep typing until one does.
    await expect(async () => {
      await composer.pressSequentially('typing ');
      await expect(member.locator('.typing')).toHaveText('Ana is typing…', { timeout: 1_000 });
    }).toPass();
    await composer.fill('');
  });
  await test.step('marks another channel unread with a mention, then read when opened', async () => {
    const bia = await memberId(seeder, 'Bia');
    await owner.getByRole('button', { name: /^random/ }).click();
    const composer = owner.getByRole('textbox', { name: 'Message #random' });
    await composer.fill(`over here <@${bia}>`);
    await composer.press('Enter');
    const random = channelButton(member, 'random');
    await expect(random).toHaveAccessibleName('random, unread, 1 mention');
    await memberApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus());
    await random.click();
    await expect(messages(member).getByText('@Bia')).toBeVisible();
    await expect(random).toHaveAccessibleName('random');
  });
}

/** A member's id, looked up by a seed member through the API. */
async function memberId(seeder: RestMember, nickname: string): Promise<number> {
  const members = await seeder.members();
  const found = members.find((member) => member.nickname === nickname);
  if (!found) {
    throw new Error(`no member called ${nickname}`);
  }
  return found.id;
}

/**
 * Another member mentions Ana in a channel she is not looking at, then deletes the
 * message: her badge clears, and the channel opens with its history, not as empty.
 */
async function deletedMention(owner: Page, seeder: RestMember, general: number): Promise<void> {
  await test.step('clears the badge of a deleted mention, and opens the channel normally', async () => {
    const ana = await memberId(seeder, 'Ana');
    const sent = await seeder.send(general, { content: `<@${ana}> never mind` });
    const button = channelButton(owner, 'general');
    await expect(button).toHaveAccessibleName('general, unread, 1 mention');
    await seeder.remove(sent.id);
    await expect(button).toHaveAccessibleName('general');
    await button.click();
    await expect(messages(owner).getByText('arrives after jumping back')).toBeInViewport();
    await expect(owner.getByText('Welcome to #general')).toHaveCount(0);
  });
}
