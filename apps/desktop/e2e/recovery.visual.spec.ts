// Visual scenarios of recovery links (ADR 0034), in both themes and both languages: the
// screen of the person recovering, from a pasted link to the member named after it, then,
// as that member, an owner, the recovery links in Server settings → Members and the
// dialog that makes one, before and after. Rendering is fixed as in visual.spec.ts; the
// origin and the new link, whose port varies, are masked.

import { expect, type Page, test } from '@playwright/test';
import { recoveryLink } from './community-recovery';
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

/** The first button of the native question: Recover. */
const RECOVER = 0;

let server: CommunityServer;
let profile: string;

test.beforeAll(requireEmojiFont);

test.beforeEach(async () => {
  server = await startCommunityServer({ seed: SEED, recoveryLinks: true });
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
    label: 'Name this device',
    recover: 'Recover membership',
    welcome: 'Welcome back, Ana',
    open: 'Open Os Amigos',
    serverMenu: 'Server options',
    settings: 'Server settings',
    members: 'Members',
    optionsCarla: 'Options for Carla',
    createCarla: 'Create a recovery link for Carla',
    dialog: 'Recovery link for Carla',
    confirm: /I am talking to Carla/,
    create: 'Create recovery link',
    created: 'Recovery link',
  },
  'pt-BR': {
    continue: 'Continuar',
    link: 'Link de convite',
    label: 'Dê um nome a este dispositivo',
    recover: 'Recuperar participação',
    welcome: 'Que bom ter você de volta, Ana',
    open: 'Abrir Os Amigos',
    serverMenu: 'Opções do servidor',
    settings: 'Configurações do servidor',
    members: 'Membros',
    optionsCarla: 'Opções de Carla',
    createCarla: 'Criar um link de recuperação para Carla',
    dialog: 'Link de recuperação para Carla',
    confirm: /estou falando com Carla/,
    create: 'Criar link de recuperação',
    created: 'Link de recuperação',
  },
} as const;

type Labels = (typeof labels)[keyof typeof labels];
type Shot = ReturnType<typeof screenshotter>;

for (const scenario of scenarios) {
  test(`recovery links (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        const ui = labels[scenario.locale];
        await applyScenario(page, scenario);
        const shot = screenshotter(page, scenario);
        await answerDialogs(app, RECOVER);
        await recover(page, ui, shot);
        await expect(page.locator('.message')).toHaveCount(11);
        await settings(page, ui, shot);
      },
      RENDERING,
    );
  });
}

/** The recover screen from a pasted link, then the member it recovered. */
async function recover(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByLabel(ui.link).fill(recoveryLink(server));
  await page.getByRole('button', { name: ui.continue }).click();
  await page.getByLabel(ui.label).fill('Laptop');
  await shot('recover-form');
  await page.getByRole('button', { name: ui.recover }).click();
  await expect(page.getByRole('heading', { name: ui.welcome })).toBeFocused();
  await shot('recover-done');
  await page.getByRole('button', { name: ui.open }).click();
}

/** The usable links in Members, then the dialog that makes one, and the link it made. */
async function settings(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('button', { name: ui.serverMenu }).click();
  await page.getByRole('menuitem', { name: ui.settings }).click();
  const dialog = page.getByRole('dialog', { name: ui.settings });
  await dialog.getByRole('tab', { name: ui.members }).click();
  await expect(dialog.locator('.admin-list__revoke')).toHaveCount(1);
  await shot('settings-recovery-links');
  await dialog.getByRole('button', { name: ui.optionsCarla }).click();
  await page.getByRole('menuitem', { name: ui.createCarla }).click();
  const create = page.getByRole('dialog', { name: ui.dialog });
  await expect(create.getByRole('alert')).toBeVisible();
  await shot('recovery-link-form');
  await create.getByRole('checkbox', { name: ui.confirm }).check();
  await create.getByRole('button', { name: ui.create }).click();
  await expect(create.getByLabel(ui.created)).toHaveValue(/\/r\/ucq2fi5euwtkpkfjvkv2zlnov4#pc1-/);
  await shot('recovery-link-created');
}
