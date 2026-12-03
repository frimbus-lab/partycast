// Visual scenarios of getting in and staying in, in both themes and both languages:
// joining with a server's address and its password (joining.md §4), then, as Ana, an
// owner, a member's devices and the question before revoking one (chat.md §11), the
// question before removing a member's recovery phrase (§14), and Server settings → Access
// with the question before removing the password. Rendering is fixed as in
// visual.spec.ts; the origin, whose port varies, is masked, in the address field too.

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

/** The first button of the native question: Trust and continue. */
const TRUST = 0;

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
    byAddress: 'Join with the server’s address',
    address: 'Server address',
    continue: 'Continue',
    nickname: 'Your nickname',
    password: 'Server password',
    join: 'Join server',
    serverMenu: 'Server options',
    settings: 'Server settings',
    members: 'Members',
    access: 'Access',
    optionsCarla: 'Options for Carla',
    devicesCarla: 'Devices of Carla',
    devicesDialog: 'Carla’s devices',
    revokeLaptop: 'Revoke Laptop of Carla',
    removePhrase: 'Remove Carla’s recovery phrase',
    removePassword: 'Remove password',
    cancel: 'Cancel',
  },
  'pt-BR': {
    byAddress: 'Entrar com o endereço do servidor',
    address: 'Endereço do servidor',
    continue: 'Continuar',
    nickname: 'Seu apelido',
    password: 'Senha do servidor',
    join: 'Entrar no servidor',
    serverMenu: 'Opções do servidor',
    settings: 'Configurações do servidor',
    members: 'Membros',
    access: 'Acesso',
    optionsCarla: 'Opções de Carla',
    devicesCarla: 'Dispositivos de Carla',
    devicesDialog: 'Dispositivos de Carla',
    revokeLaptop: 'Revogar Laptop de Carla',
    removePhrase: 'Remover a frase de recuperação de Carla',
    removePassword: 'Remover senha',
    cancel: 'Cancelar',
  },
} as const;

type Labels = (typeof labels)[keyof typeof labels];
type Shot = ReturnType<typeof screenshotter>;

for (const scenario of scenarios) {
  test(`access (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        const ui = labels[scenario.locale];
        await applyScenario(page, scenario);
        const shot = screenshotter(page, scenario);
        await answerDialogs(app, TRUST);
        await joinByAddress(page, ui, shot);
        // Joining, then connecting and loading the channel, as in the other server waits.
        await expect(page.locator('.message')).toHaveCount(11, { timeout: 15_000 });
        await members(page, ui, shot);
        await access(page, ui, shot);
      },
      RENDERING,
    );
  });
}

/** The address form, then the join form with the password, then joining. */
async function joinByAddress(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('button', { name: ui.byAddress }).click();
  await page.getByLabel(ui.address).fill(server.origin);
  await shot('address-form', { mask: ['#server-address'] });
  await page.getByRole('button', { name: ui.continue }).click();
  await page.getByLabel(ui.nickname).fill('Ana');
  await page.getByLabel(ui.password).fill('correct horse');
  await shot('address-join');
  await page.getByRole('button', { name: ui.join }).click();
}

/** Server settings at `section`. */
async function openSettings(page: Page, ui: Labels, section: string) {
  await page.getByRole('button', { name: ui.serverMenu }).click();
  await page.getByRole('menuitem', { name: ui.settings }).click();
  const dialog = page.getByRole('dialog', { name: ui.settings });
  await dialog.getByRole('tab', { name: section }).click();
  return dialog;
}

/** Carla's devices and the question before revoking one; then removing her phrase. */
async function members(page: Page, ui: Labels, shot: Shot): Promise<void> {
  const settings = await openSettings(page, ui, ui.members);
  await settings.getByRole('button', { name: ui.optionsCarla }).click();
  await page.getByRole('menuitem', { name: ui.devicesCarla }).click();
  const devices = page.getByRole('dialog', { name: ui.devicesDialog });
  await expect(devices.getByRole('listitem')).toHaveCount(2);
  await shot('member-devices');
  await devices.getByRole('button', { name: ui.revokeLaptop }).click();
  await shot('member-device-revoke');
  await page.getByRole('alertdialog').getByRole('button', { name: ui.cancel }).click();
  await page.keyboard.press('Escape');
  await settings.getByRole('button', { name: ui.optionsCarla }).click();
  await page.getByRole('menuitem', { name: ui.removePhrase }).click();
  await shot('member-phrase-remove');
  await page.getByRole('alertdialog').getByRole('button', { name: ui.cancel }).click();
  await page.keyboard.press('Escape');
}

/** Server settings → Access, and the question before removing the password. */
async function access(page: Page, ui: Labels, shot: Shot): Promise<void> {
  const settings = await openSettings(page, ui, ui.access);
  await expect(settings.getByRole('button', { name: ui.removePassword })).toBeVisible();
  await shot('settings-access');
  await settings.getByRole('button', { name: ui.removePassword }).click();
  await shot('access-remove');
}
