// Visual scenarios of administering the test community as its owner, in both themes and
// both languages: creating and deleting a channel, a new invitation's link, and the
// server settings' members, a kick's question, the bans, invitations and audit log.
// Rendering is fixed as in visual.spec.ts; the invitation link, whose port varies, is
// masked with the origin.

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

/** Someone who joins while the settings are open, waiting for approval (ADR 0024). */
const NEWCOMER = { id: 6, nickname: 'Nina', role: 'newMember', joinedAt: 1_768_478_400 };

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
    createChannel: 'Create channel',
    channelName: 'Channel name',
    deleteChannel: 'Delete channel',
    serverMenu: 'Server options',
    invite: 'Invite people',
    createLink: 'Create link',
    settings: 'Server settings',
    invitations: 'Invitations',
    audit: 'Audit log',
    revoke: 'Revoke',
    everything: 'That is everything recorded.',
    overview: 'Overview',
    members: 'Members',
    optionsCarla: 'Options for Carla',
    kickCarla: 'Kick Carla',
    approveNina: 'Approve Nina',
    cancel: 'Cancel',
    bans: 'Bans',
    liftFabi: 'Lift the ban on Fabi',
  },
  'pt-BR': {
    continue: 'Continuar',
    link: 'Link de convite',
    nickname: 'Seu apelido',
    join: 'Entrar no servidor',
    createChannel: 'Criar canal',
    channelName: 'Nome do canal',
    deleteChannel: 'Apagar canal',
    serverMenu: 'Opções do servidor',
    invite: 'Convidar pessoas',
    createLink: 'Criar link',
    settings: 'Configurações do servidor',
    invitations: 'Convites',
    audit: 'Registro de auditoria',
    revoke: 'Revogar',
    everything: 'Isso é tudo o que foi registrado.',
    overview: 'Visão geral',
    members: 'Membros',
    optionsCarla: 'Opções de Carla',
    kickCarla: 'Expulsar Carla',
    approveNina: 'Aprovar Nina',
    cancel: 'Cancelar',
    bans: 'Banimentos',
    liftFabi: 'Retirar o banimento de Fabi',
  },
} as const;

type Labels = (typeof labels)[keyof typeof labels];
type Shot = ReturnType<typeof screenshotter>;

for (const scenario of scenarios) {
  test(`administration (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        const ui = labels[scenario.locale];
        await applyScenario(page, scenario);
        await page.getByRole('button', { name: ui.continue }).click();
        await page.getByLabel(ui.link).fill(server.link());
        await page.getByRole('button', { name: ui.continue }).click();
        await answerDialogs(app, JOIN);
        await page.getByLabel(ui.nickname).fill('Ana');
        await page.getByRole('button', { name: ui.join }).click();
        await expect(page.locator('.message')).toHaveCount(11);
        const shot = screenshotter(page, scenario);
        await channels(page, ui, shot);
        await invite(page, ui, shot);
        await settings(page, ui, shot);
      },
      RENDERING,
    );
  });
}

/** The dialog that creates a channel, and the question before deleting one. */
async function channels(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('button', { name: ui.createChannel }).click();
  await page.getByLabel(ui.channelName).fill('watch-party');
  await shot('channel-create');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^clips/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: ui.deleteChannel }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await shot('channel-delete');
  await page.keyboard.press('Escape');
}

/** A new invitation's choices, then its link, ready to copy. */
async function invite(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('button', { name: ui.serverMenu }).click();
  await page.getByRole('menuitem', { name: ui.invite }).click();
  // The choices, with Needs approval on (ADR 0024).
  await expect(page.getByRole('switch')).toBeChecked();
  await shot('invite-form');
  await page.getByRole('button', { name: ui.createLink }).click();
  await expect(page.getByLabel(ui.link)).toHaveValue(/\/i\/watchparty#pc1-/);
  await shot('invite-link');
  await page.keyboard.press('Escape');
}

/** The server settings, section by section. */
async function settings(page: Page, ui: Labels, shot: Shot): Promise<void> {
  await page.getByRole('button', { name: ui.serverMenu }).click();
  await page.getByRole('menuitem', { name: ui.settings }).click();
  const dialog = page.getByRole('dialog', { name: ui.settings });
  await expect(dialog.getByRole('tab', { name: ui.overview })).toBeFocused();
  // The welcome channel.
  await expect(dialog.getByRole('combobox')).toHaveCount(1);
  await shot('settings-overview');
  await dialog.getByRole('tab', { name: ui.members }).click();
  server.push({ type: 'memberJoined', member: NEWCOMER });
  await expect(dialog.getByRole('button', { name: ui.approveNina })).toBeVisible();
  // The roles of Bruno, Carla, Diego and Elis.
  await expect(dialog.getByRole('combobox')).toHaveCount(4);
  await shot('settings-members');
  await dialog.getByRole('button', { name: ui.optionsCarla }).click();
  await page.getByRole('menuitem', { name: ui.kickCarla }).click();
  const question = page.getByRole('alertdialog');
  await expect(question.getByRole('button', { name: ui.cancel })).toBeFocused();
  await shot('settings-kick');
  await question.getByRole('button', { name: ui.cancel }).click();
  await dialog.getByRole('tab', { name: ui.bans }).click();
  await expect(dialog.getByRole('button', { name: ui.liftFabi })).toBeVisible();
  await shot('settings-bans');
  await dialog.getByRole('tab', { name: ui.invitations }).click();
  await expect(dialog.getByRole('button', { name: ui.revoke })).toHaveCount(2);
  await shot('settings-invitations');
  await dialog.getByRole('tab', { name: ui.audit }).click();
  await expect(dialog.getByText(ui.everything)).toBeVisible();
  await shot('settings-audit');
  await page.keyboard.press('Escape');
}
