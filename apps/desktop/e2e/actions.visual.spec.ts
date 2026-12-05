// Visual scenarios of the message actions and keyboard features, in both themes and both
// languages, against the test community: a message's toolbar, the reply bar, the
// reaction picker, mention suggestions, the quick switcher (also narrowed by a prefix), a
// channel's notification settings, the shortcut sheet, and the placeholder a deleted
// message leaves. Rendering is fixed as in visual.spec.ts.

import { expect, type Page, test } from '@playwright/test';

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

process.env.TZ = 'UTC';

/** The first button of the native join question. */
const JOIN = 0;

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

const labels = {
  en: {
    continue: 'Continue',
    link: 'Invitation link',
    nickname: 'Your nickname',
    join: 'Join server',
    reply: 'Reply',
    react: 'Add reaction',
    composer: 'Message #general',
    switcher: 'Channel, server or setting',
    settingsQuery: '>theme',
  },
  'pt-BR': {
    continue: 'Continuar',
    link: 'Link de convite',
    nickname: 'Seu apelido',
    join: 'Entrar no servidor',
    reply: 'Responder',
    react: 'Adicionar reação',
    composer: 'Mensagem em #general',
    switcher: 'Canal, servidor ou configuração',
    settingsQuery: '>tema',
  },
} as const;

type Labels = (typeof labels)[keyof typeof labels];
type Shot = ReturnType<typeof screenshotter>;

for (const scenario of scenarios) {
  test(`message actions and keyboard features (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        const ui = labels[scenario.locale];
        await applyScenario(page, scenario);
        // Pasted, not opened with the app: the reload above could drop an opened link.
        await page.getByRole('button', { name: ui.continue }).click();
        await page.getByLabel(ui.link).fill(server.link());
        await page.getByRole('button', { name: ui.continue }).click();
        await answerDialogs(app, JOIN);
        await page.getByLabel(ui.nickname).fill('Ana');
        await page.getByRole('button', { name: ui.join }).click();
        await expect(page.locator('.message')).toHaveCount(11);
        const shot = screenshotter(page, scenario);
        await messageActions(page, ui, shot);
        await composing(page, ui, shot);
        await keyboard(page, ui, shot);
        await deletion(page, ui, shot);
      },
      RENDERING,
    );
  });
}

/**
 * Waits until the message list rests where this channel opens, at its end, with the same
 * height over two frames. Rows lay out lazily (`content-visibility`), so for a few frames
 * after they appear the list grows and the view is placed again. Hovering a row before
 * then can make Playwright scroll the row into view, which the list takes for the
 * reader's own scrolling: it stops following the end, and the screenshot shows another
 * part of the conversation.
 */
async function listAtRest(page: Page): Promise<void> {
  const settled = () =>
    page.locator('.chat__scroller').evaluate(
      (list) =>
        new Promise<boolean>((resolve) => {
          const height = list.scrollHeight;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const atEnd = list.scrollHeight - list.clientHeight - list.scrollTop < 1;
              resolve(atEnd && list.scrollHeight === height);
            }),
          );
        }),
    );
  await expect.poll(settled).toBe(true);
}

/** A message's toolbar on hover, and the reaction picker. */
async function messageActions(page: Page, ui: Labels, shot: Shot): Promise<void> {
  const message = page.locator('[data-key="message-36"]');
  await listAtRest(page);
  await message.hover();
  await expect(message.getByRole('toolbar')).toBeVisible();
  await shot('message-actions', { hover: true });
  await message.getByRole('toolbar').getByRole('button', { name: ui.react }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot('reaction-picker');
  await page.keyboard.press('Escape');
}

/** The reply bar, and mention suggestions. */
async function composing(page: Page, ui: Labels, shot: Shot): Promise<void> {
  const message = page.locator('[data-key="message-37"]');
  await message.hover();
  await message.getByRole('toolbar').getByRole('button', { name: ui.reply }).click();
  const composer = page.getByRole('textbox', { name: ui.composer });
  await composer.fill('Same map works for me');
  await shot('reply-bar');
  await composer.press('Escape');
  await composer.fill('see you there @');
  await expect(page.getByRole('listbox')).toBeVisible();
  await shot('mention-autocomplete');
  await composer.press('Escape');
  await composer.fill('');
}

/** The quick switcher, a channel's notification settings and the shortcut sheet. */
async function keyboard(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.keyboard.press('ControlOrMeta+K');
  const switcher = page.getByRole('combobox', { name: ui.switcher });
  await switcher.fill('g');
  await shot('quick-switcher');
  await switcher.fill(ui.settingsQuery);
  await expect(page.getByRole('option').first()).toBeVisible();
  await shot('quick-switcher-prefix');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^game-night/ }).click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await shot('notification-settings');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+/');
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot('shortcut-sheet');
  await page.keyboard.press('Escape');
}

/**
 * Messages deleted while shown: one in view leaves a placeholder, and one scrolled out of
 * view leaves the reply to it saying so.
 */
async function deletion(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('textbox', { name: ui.composer }).focus();
  server.push({ type: 'messageDeleted', channelId: 1, messageId: 33 });
  server.push({ type: 'messageDeleted', channelId: 1, messageId: 38 });
  await expect(page.locator('[data-key="deleted-38"]')).toBeVisible();
  await listAtRest(page);
  await shot('message-deleted');
}
