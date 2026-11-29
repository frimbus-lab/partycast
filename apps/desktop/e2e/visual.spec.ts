// Visual scenarios: screenshots of first run, joining, failures, the shell and chat, in
// both themes and both locales, compared with the committed baselines in
// e2e/__screenshots__. The app joins a test community with fixed data and a fixed key, so
// every run renders the same pixels: the fonts are bundled, animations and the caret are
// off, the pointer rests in a corner, the origin (whose port varies) is masked, times are
// shown in UTC, and no scenario shows anything derived from the clock. Baselines are
// rendered on Linux (CI runs this project under xvfb); CONTRIBUTING.md says how to
// update them.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { type CommunityServer, startCommunityServer } from './community-server';
import { answerDialogs, removeProfile, temporaryProfile, withApp } from './support';
import {
  applyScenario,
  RENDERING,
  requireEmojiFont,
  SEED,
  scenarios,
  screenshotter,
} from './visual-support';

test.skip(process.platform !== 'linux', 'baselines are rendered on Linux');

// The app inherits the time zone, so message times and day dividers are the same anywhere.
process.env.TZ = 'UTC';

const REINSTALLED_SEED = new Uint8Array(32).fill(9);
const JOIN = 0;
const CANCEL = 1;
let server: CommunityServer;
let profile: string;

test.beforeAll(requireEmojiFont);

test.beforeEach(async () => {
  server = await startCommunityServer({ seed: SEED });
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await server.close();
  await removeProfile(profile);
});

type Labels = (typeof labels)[keyof typeof labels];

/** One scenario's app window, its labels, and a screenshot named for its theme and locale. */
interface Scenario {
  readonly page: Page;
  readonly app: ElectronApplication;
  readonly ui: Labels;
  shot(name: string): Promise<void>;
}

for (const { theme, locale } of scenarios) {
  test(`first run, joining, failures and the shell (${theme}, ${locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        await applyScenario(page, { theme, locale });
        const scenario = {
          page,
          app,
          ui: labels[locale],
          shot: screenshotter(page, { theme, locale }),
        };
        await firstRun(scenario);
        await join(scenario);
        await narrowMembers(scenario);
        await chat(scenario);
        await pinConflict(scenario);
      },
      RENDERING,
    );
  });
}

async function firstRun({ page, ui, shot }: Scenario): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(ui.firstRun);
  await shot('add-first-run');
  await page.getByRole('button', { name: ui.continue }).click();
  await shot('add-empty');
  await page.getByLabel(ui.link).fill('https://example.com/not-an-invitation');
  await page.getByRole('button', { name: ui.continue }).click();
  await expect(page.getByRole('heading', { name: ui.failed })).toBeVisible();
  await shot('invitation-invalid');
  await page.getByRole('button', { name: ui.anotherLink }).click();
}

async function join({ page, app, ui, shot }: Scenario): Promise<void> {
  await page.getByLabel(ui.link).fill(server.link());
  await page.getByRole('button', { name: ui.continue }).click();
  await expect(page.getByRole('heading', { name: 'Os Amigos' })).toBeVisible();
  await shot('join');
  await page.getByLabel(ui.nickname).fill('   ');
  await page.getByRole('button', { name: ui.join }).click();
  await shot('join-nickname-empty');
  await answerDialogs(app, CANCEL);
  await page.getByLabel(ui.nickname).fill('Ana');
  await page.getByRole('button', { name: ui.join }).click();
  await expect(page.getByRole('status')).toHaveText(ui.cancelled);
  await shot('join-cancelled');
  await answerDialogs(app, JOIN);
  await page.getByRole('button', { name: ui.join }).click();
  await expect(page.getByRole('status').first()).toHaveText(ui.connected);
  await expect(page.locator('.message')).toHaveCount(11);
  await shot('shell');
}

/** Resizes the window's content, as a person dragging its edge would. */
const resize = (app: ElectronApplication, width: number) =>
  app.evaluate(({ BrowserWindow }, size) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(size, 800);
  }, width);

/**
 * A window too narrow for the member column: the list is out of the way until asked for,
 * then over the chat's end, and Escape or a press outside it puts it away again.
 */
async function narrowMembers({ page, app, ui, shot }: Scenario): Promise<void> {
  await resize(app, 1000);
  await expect(page.getByRole('complementary')).toBeHidden();
  const toggle = page.getByRole('button', { name: ui.members, exact: true });
  await toggle.click();
  await expect(page.getByRole('button', { name: ui.hideMembers })).toBeFocused();
  await shot('members-overlay');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary')).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.getByRole('heading', { name: 'Os Amigos' }).click();
  await expect(page.getByRole('complementary')).toBeHidden();
  await resize(app, 1280);
  await expect(page.getByRole('complementary')).toBeVisible();
}

/**
 * The conversation in #general with two people typing and a spoiler revealed, then
 * scrolled up to its highlighted code block, the busy #game-night opened at its unread
 * divider and then read down to the "new messages" pill, and an empty channel.
 */
async function chat({ page, ui, shot }: Scenario): Promise<void> {
  // Typing indicators last 6 seconds; keep them coming while the screenshot settles.
  const typing = () => {
    for (const memberId of [2, 3]) {
      server.push({ type: 'typing', channelId: 1, memberId });
    }
  };
  typing();
  const repeat = setInterval(typing, 2_000);
  try {
    await expect(page.locator('.typing')).toHaveText(ui.typing);
    await page.getByRole('button', { name: ui.spoiler }).last().click();
    await expect(page.locator('.spoiler--revealed')).toHaveText('the host wins again');
    await shot('chat-typing-spoiler');
    const code = page.locator('[data-key="message-33"] pre[data-language="toml"]');
    await code.scrollIntoViewIfNeeded();
    await expect(code.locator('.hljs-section')).toHaveText('[server]');
    await shot('chat-code');
  } finally {
    clearInterval(repeat);
  }
  await page.getByRole('button', { name: /^game-night/ }).click();
  // Thirty unread: the channel opens at the divider, which stays when reading down.
  await expect(page.locator('[data-key="unread"]')).toBeInViewport();
  await shot('chat-unread');
  await page.locator('.chat__scroller').hover();
  await page.mouse.wheel(0, 10_000);
  await expect(page.locator('.unread-pill')).toBeVisible();
  await expect(page.locator('[data-key="message-82"]')).toBeInViewport();
  await shot('chat-unread-pill');
  await page.getByRole('button', { name: /^off-topic/ }).click();
  await expect(page.getByText(ui.empty)).toBeVisible();
  await shot('chat-empty');
}

/** The server comes back on the same origin with a new key, as after a reinstall. */
async function pinConflict({ page, ui, shot }: Scenario): Promise<void> {
  const port = Number(new URL(server.origin).port);
  await server.close();
  server = await startCommunityServer({ port, seed: REINSTALLED_SEED });
  await page.getByRole('button', { name: ui.addServer }).click();
  await page.getByLabel(ui.link).fill(server.link());
  await page.getByRole('button', { name: ui.continue }).click();
  await expect(page.getByRole('button', { name: ui.forget })).toBeVisible();
  await shot('pin-conflict');
}

const labels = {
  en: {
    firstRun: 'Got an invitation?',
    continue: 'Continue',
    link: 'Invitation link',
    failed: 'This invitation didn’t work',
    anotherLink: 'Use another link',
    nickname: 'Your nickname',
    join: 'Join server',
    cancelled: 'Joining cancelled. Join whenever you’re ready.',
    connected: 'Connected',
    addServer: 'Add a server',
    forget: 'Forget server',
    typing: 'Bruno and Carla are typing…',
    spoiler: 'Spoiler, hidden. Activate to reveal it.',
    empty: 'Welcome to #off-topic',
    members: 'Members',
    hideMembers: 'Hide the member list',
  },
  'pt-BR': {
    firstRun: 'Recebeu um convite?',
    continue: 'Continuar',
    link: 'Link de convite',
    failed: 'Este convite não funcionou',
    anotherLink: 'Usar outro link',
    nickname: 'Seu apelido',
    join: 'Entrar no servidor',
    cancelled: 'Entrada cancelada. Entre quando quiser.',
    connected: 'Conectado',
    addServer: 'Adicionar um servidor',
    forget: 'Esquecer servidor',
    typing: 'Bruno e Carla estão digitando…',
    spoiler: 'Spoiler, oculto. Ative para revelar.',
    empty: 'Boas-vindas a #off-topic',
    members: 'Membros',
    hideMembers: 'Ocultar a lista de membros',
  },
} as const;
