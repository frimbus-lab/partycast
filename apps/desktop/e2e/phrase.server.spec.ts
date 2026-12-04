// The recovery phrase against real servers (ADR 0033, chat.md §14, joining §7). A device
// on two servers makes a phrase in User Settings → Advanced; its profile is lost; a fresh
// profile recovers from the first-run screen with the twelve words and the first server's
// address alone, lands on both servers as the same member with the old device signed out,
// and replaces the phrase at once. Then a first
// phrase made while a second device exists waits, and that device approves it.
// `mise run test:desktop-server` starts the first server and builds the second's binary.

import { expect, type Page, test } from '@playwright/test';

import { freshAttempt } from './attempt';
import {
  ageKeys,
  makePhrase,
  openPhraseWindow,
  phraseStates,
  phraseWindowFrom,
  typeToRecover,
  writeDown,
} from './phrase-window';
import { type SecondServer, startSecondServer } from './second-server';
import { answerDialogs, askedDialogs, removeProfile, temporaryProfile, withApp } from './support';

const COMMUNITY = 'Desktop end-to-end test';
const SECOND = 'Second end-to-end server';
const CONFIRM = 0;
const ORIGIN = process.env.PARTYCAST_ORIGIN ?? '';

let second: SecondServer | undefined;
const profiles: string[] = [];

test.beforeAll(async () => {
  second = await startSecondServer(SECOND);
});

test.afterAll(async () => {
  await second?.stop();
});

test.afterEach(async () => {
  await Promise.all(profiles.splice(0).map(removeProfile));
});

async function profile(): Promise<string> {
  const made = await temporaryProfile();
  profiles.push(made);
  return made;
}

/** Joins with the invitation the app opened with, and waits to be connected. */
async function join(page: Page, nickname: string): Promise<void> {
  await page.getByLabel('Your nickname').fill(nickname);
  await page.getByRole('button', { name: 'Join server' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Connected', { timeout: 15_000 });
}

/** The member id on each joined server, from a fresh session. */
const memberIds = (page: Page) =>
  page.evaluate(async () => {
    const servers = await window.partycast.servers.list();
    const sessions = await Promise.all(
      servers.map((s) => window.partycast.servers.signIn(s.origin)),
    );
    return sessions.map((s) => (s.ok ? s.value.member.id : s.reason));
  });

test('a lost device’s member comes back on both servers from twelve words and one address', async () => {
  test.setTimeout(300_000);
  const { owner } = await freshAttempt();
  const secondLink = second?.invite('member', 1) ?? '';
  const lost = await profile();
  const { words, members } = await withApp(
    lost,
    async (page, app) => {
      await answerDialogs(app, CONFIRM);
      await join(page, 'Ana');
      const joined = await page.evaluate(
        (link) => window.partycast.servers.join(link, 'Ana'),
        secondLink,
      );
      expect(joined.ok).toBe(true);
      // User Settings → Advanced → Identity → Recovery phrase.
      await page.getByRole('button', { name: 'User Settings' }).click();
      await page.getByRole('tab', { name: 'Advanced' }).click();
      const create = page.getByRole('button', { name: 'Create a recovery phrase' });
      const secure = await phraseWindowFrom(app, create);
      const made = await makePhrase(secure);
      await expect(secure.getByText('In effect')).toHaveCount(2);
      await finish(secure);
      await expect(page.getByText('Your recovery phrase is made.')).toBeVisible();
      expect((await askedDialogs(app)).join('\n')).toContain('Make this your recovery phrase?');
      await expect
        .poll(() => phraseStates(page))
        .toEqual([
          [COMMUNITY, 'inEffect'],
          [SECOND, 'inEffect'],
        ]);
      return { words: made, members: await memberIds(page) };
    },
    [owner.replace(/^http:/, 'partycast:')],
  );

  await withApp(await profile(), async (page, app) => {
    await answerDialogs(app, CONFIRM);
    // The first-run screen's way in.
    const recover = page.getByRole('button', { name: 'Recover with my recovery phrase' });
    const secure = await phraseWindowFrom(app, recover);
    expect(await page.evaluate(() => typeof (window as { phrase?: unknown }).phrase)).toBe(
      'undefined',
    );
    expect(await secure.evaluate(() => typeof (window as { partycast?: unknown }).partycast)).toBe(
      'undefined',
    );
    await typeToRecover(secure, words, ORIGIN);
    // The window's text, without the fields' values: what it says if recovering stalls.
    const shown = async () => (await secure.locator('main').textContent()) ?? '';
    await expect.poll(shown, { timeout: 60_000 }).toMatch(/Recovered[\s\S]*Recovered/);
    expect((await askedDialogs(app)).join('\n')).toContain(`Trust ${COMMUNITY}?`);
    await secure.getByRole('button', { name: 'Continue' }).click();
    await secure.getByRole('button', { name: 'Make a new phrase' }).click();
    const replacement = await writeDown(secure);
    await expect(secure.getByText('Your old phrase stopped working')).toBeVisible({
      timeout: 30_000,
    });
    expect(replacement).not.toEqual(words);
    await finish(secure);
    // The app opens with every server it recovered.
    const rail = page.getByRole('navigation', { name: 'Servers' });
    await expect(rail.getByRole('button', { name: COMMUNITY, exact: true })).toBeVisible();
    await expect(rail.getByRole('button', { name: SECOND, exact: true })).toBeVisible();
    expect(await memberIds(page)).toEqual(members);
  });

  await withApp(lost, async (page) => {
    await expect
      .poll(() => memberIds(page), { timeout: 30_000 })
      .toEqual(['device_revoked', 'device_revoked']);
  });
});

test('a first phrase waits while a second device exists, and that device approves it', async () => {
  test.setTimeout(300_000);
  const { owner } = await freshAttempt();
  const [desk, laptop] = [await profile(), await profile()];
  await withApp(
    desk,
    async (deskPage, deskApp) => {
      await answerDialogs(deskApp, CONFIRM);
      await join(deskPage, 'Ana');
      await withApp(laptop, async (laptopPage, laptopApp) => {
        await answerDialogs(laptopApp, CONFIRM);
        await link(deskPage, laptopPage);
        await ageKeys();
        const { secure, outcome } = await openPhraseWindow(deskApp, deskPage, 'create');
        await makePhrase(secure);
        await expect(secure.getByText(/Starts in seven days/)).toBeVisible();
        await finish(secure);
        expect(await outcome).toBe('done');
        // The desk posts its sibling message; then the laptop reads it.
        await expect.poll(() => undelivered(deskPage), { timeout: 60_000 }).toBe(0);
        await expect
          .poll(
            () =>
              laptopPage.evaluate(
                async () => (await window.partycast.recoveryPhrase.status()).pendingChange !== null,
              ),
            { timeout: 90_000 },
          )
          .toBe(true);
        expect(
          await laptopPage.evaluate(() => window.partycast.recoveryPhrase.confirmChange()),
        ).toBe('done');
        expect((await askedDialogs(laptopApp)).join('\n')).toContain(
          'This device also approves it on',
        );
        await expect
          .poll(() => phraseStates(deskPage), { timeout: 30_000 })
          .toEqual([[COMMUNITY, 'inEffect']]);
      });
    },
    [owner.replace(/^http:/, 'partycast:')],
  );
});

/** Links `guest` to `host` through the script server's relay. */
async function link(host: Page, guest: Page): Promise<void> {
  const started = await host.evaluate(() => window.partycast.linking.start());
  const code = started.outcome === 'started' ? started.invite.code : '';
  const joined = await guest.evaluate(
    (text) => window.partycast.linking.join(text, 'Laptop'),
    code,
  );
  expect(joined).toMatchObject({ outcome: 'connecting' });
  const phase = (page: Page) =>
    page.evaluate(async () => (await window.partycast.linking.state())?.phase);
  await expect.poll(() => phase(guest), { timeout: 30_000 }).toBe('done');
  await expect.poll(() => phase(host), { timeout: 30_000 }).toBe('done');
}

/** "Done" ends the flow, which closes the secure window as the click lands. */
async function finish(secure: Page): Promise<void> {
  const closed = secure.waitForEvent('close');
  await secure
    .getByRole('button', { name: 'Done' })
    .click({ noWaitAfter: true })
    .catch(() => undefined);
  await closed;
}

/** How many sibling messages `page`'s device has not posted yet. */
const undelivered = (page: Page) =>
  page.evaluate(async () =>
    (await window.partycast.devices.notices())
      .filter((n) => n.kind === 'undelivered')
      .reduce((all, n) => all + (n.kind === 'undelivered' ? n.messages : 0), 0),
  );
