// Visual scenarios of the User Settings, in both themes and both languages, against the
// test community: My Profile with a default nickname, the settings search with matches
// and with none, Appearance, the joined server's notifications, and Voice & Video with
// Chromium's fake devices. Rendering is fixed as
// in visual.spec.ts.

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
    join: 'Join server',
    settings: 'User Settings',
    nickname: 'Default nickname',
    save: 'Save',
    saved: 'Saved.',
    appearance: 'Appearance',
    notifications: 'Notifications',
    voice: 'Voice & Video',
    microphone: 'Microphone',
    search: 'Search settings',
    query: 'theme',
    noneFound: 'No settings found',
  },
  'pt-BR': {
    continue: 'Continuar',
    link: 'Link de convite',
    join: 'Entrar no servidor',
    settings: 'Configurações de usuário',
    nickname: 'Apelido padrão',
    save: 'Salvar',
    saved: 'Salvo.',
    appearance: 'Aparência',
    notifications: 'Notificações',
    voice: 'Voz e vídeo',
    microphone: 'Microfone',
    search: 'Buscar nas configurações',
    query: 'tema',
    noneFound: 'Nenhuma configuração encontrada',
  },
} as const;

type Labels = (typeof labels)[keyof typeof labels];

for (const scenario of scenarios) {
  test(`user settings (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        const ui = labels[scenario.locale];
        await applyScenario(page, scenario);
        await joinWithDefaultNickname(page, ui);
        await page.getByRole('button', { name: ui.continue }).click();
        await page.getByLabel(ui.link).fill(server.link());
        await page.getByRole('button', { name: ui.continue }).click();
        await answerDialogs(app, JOIN);
        await page.getByRole('button', { name: ui.join }).click();
        await expect(page.locator('.message')).toHaveCount(11);
        await settings(page, ui, screenshotter(page, scenario));
      },
      // Chromium's fake microphone and camera, so the device names are the same anywhere.
      [...RENDERING, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    );
  });
}

/** Saves a default nickname before joining, which then needs no typing. */
async function joinWithDefaultNickname(page: Page, ui: Labels): Promise<void> {
  await page.getByRole('button', { name: ui.settings }).click();
  await page.getByLabel(ui.nickname).fill('Ana');
  await page.getByRole('button', { name: ui.save }).click();
  await expect(page.getByText(ui.saved)).toBeVisible();
  await page.keyboard.press('Escape');
}

async function settings(page: Page, ui: Labels, shot: ReturnType<typeof screenshotter>) {
  await page.getByRole('button', { name: ui.settings }).click();
  await expect(page.getByLabel(ui.nickname)).toHaveValue('Ana');
  await shot('user-settings-profile');
  await search(page, ui, shot);
  await page.getByRole('tab', { name: ui.appearance }).click();
  await shot('user-settings-appearance');
  await page.getByRole('tab', { name: ui.notifications }).click();
  await expect(page.getByRole('tabpanel').getByRole('combobox')).toBeVisible();
  await shot('user-settings-notifications');
  await page.getByRole('tab', { name: ui.voice }).click();
  await expect(
    page.getByRole('combobox', { name: ui.microphone }).locator('option'),
  ).not.toHaveCount(1);
  await shot('user-settings-voice');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
}

/** The search with a few matches, then with none; cleared again with Escape. */
async function search(page: Page, ui: Labels, shot: ReturnType<typeof screenshotter>) {
  const field = page.getByRole('combobox', { name: ui.search });
  await field.fill(ui.query);
  await expect(page.getByRole('option').first()).toBeVisible();
  await shot('user-settings-search');
  await field.fill('xyzzy');
  await expect(page.locator('.settings-search__empty')).toHaveText(ui.noneFound);
  await shot('user-settings-search-none');
  await field.press('Escape');
  await expect(field).toHaveValue('');
}
