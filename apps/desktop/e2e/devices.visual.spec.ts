// Visual scenarios of the person's own devices and recovery phrase, in both themes and
// both languages: "Link to an existing device" at first run, then, joined to the test
// community, User Settings → Devices (this device and a linked laptop, and Link a
// device) and Advanced → Identity → Recovery phrase. Rendering is fixed as in
// visual.spec.ts; the origin, whose port varies, is masked.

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

/** The first button of the native questions: trust the server, join. */
const YES = 0;

let server: CommunityServer;
let profile: string;

test.beforeAll(requireEmojiFont);

test.beforeEach(async () => {
  server = await startCommunityServer({ seed: SEED, passwordAndDevices: true });
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await server.close();
  await removeProfile(profile);
});

const labels = {
  en: {
    linkOffer: 'Link to an existing device',
    code: 'Code or link',
    back: 'Back',
    byAddress: 'Join with the server’s address',
    address: 'Server address',
    continue: 'Continue',
    nickname: 'Your nickname',
    password: 'Server password',
    join: 'Join server',
    settings: 'User Settings',
    devices: 'Devices',
    advanced: 'Advanced',
    phrase: 'Recovery phrase',
  },
  'pt-BR': {
    linkOffer: 'Vincular a um dispositivo existente',
    code: 'Código ou link',
    back: 'Voltar',
    byAddress: 'Entrar com o endereço do servidor',
    address: 'Endereço do servidor',
    continue: 'Continuar',
    nickname: 'Seu apelido',
    password: 'Senha do servidor',
    join: 'Entrar no servidor',
    settings: 'Configurações de usuário',
    devices: 'Dispositivos',
    advanced: 'Avançado',
    phrase: 'Frase de recuperação',
  },
} as const;

type Labels = (typeof labels)[keyof typeof labels];
type Shot = ReturnType<typeof screenshotter>;

for (const scenario of scenarios) {
  test(`devices (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        const ui = labels[scenario.locale];
        await applyScenario(page, scenario);
        const shot = screenshotter(page, scenario);
        await linkForm(page, ui, shot);
        await answerDialogs(app, YES);
        await join(page, ui);
        await expect(page.locator('.message')).toHaveCount(11, { timeout: 15_000 });
        await settings(page, ui, shot);
      },
      RENDERING,
    );
  });
}

/** The first-run screen's way to link to another device, and back. */
async function linkForm(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('button', { name: ui.linkOffer }).click();
  await expect(page.getByLabel(ui.code)).toBeFocused();
  await shot('link-to-device');
  await page.getByRole('button', { name: ui.back }).click();
}

async function join(page: Page, ui: Labels): Promise<void> {
  await page.getByRole('button', { name: ui.byAddress }).click();
  await page.getByLabel(ui.address).fill(server.origin);
  await page.getByRole('button', { name: ui.continue }).click();
  await page.getByLabel(ui.nickname).fill('Ana');
  await page.getByLabel(ui.password).fill('correct horse');
  await page.getByRole('button', { name: ui.join }).click();
}

async function settings(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('button', { name: ui.settings }).click();
  await page.getByRole('tab', { name: ui.devices }).click();
  await expect(page.getByRole('list', { name: ui.devices }).locator(':scope > li')).toHaveCount(2);
  // When this device was linked, and the days since each was active, follow today's date.
  await shot('user-settings-devices', { mask: ['.member-devices__facts'] });
  await page.getByRole('tab', { name: ui.advanced }).click();
  await expect(page.getByRole('region', { name: ui.phrase })).toBeVisible();
  // The app's version, lower on the same tab, changes with every release.
  await shot('user-settings-phrase', {
    mask: ['section[aria-labelledby="settings-about"] .user-settings__facts'],
  });
  await page.keyboard.press('Escape');
}
