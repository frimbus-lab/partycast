// Visual scenarios: screenshots of first run, joining, failures and the shell, in both
// themes and both locales, compared with the committed baselines in e2e/__screenshots__.
// The app joins a test community with fixed data and a fixed key, so every run renders
// the same pixels: the fonts are bundled, animations and the caret are off, the pointer
// rests in a corner, the origin (whose port varies) is masked, and no scenario shows
// anything derived from the clock. Baselines are rendered on Linux
// (CI runs this project under xvfb); CONTRIBUTING.md says how to update them.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { startCommunityServer } from './community-server';
import { answerDialogs, removeProfile, temporaryProfile, withApp } from './support';
import type { TestServer } from './test-server';

test.skip(process.platform !== 'linux', 'baselines are rendered on Linux');

const SEED = new Uint8Array(32).fill(7);
const REINSTALLED_SEED = new Uint8Array(32).fill(9);
const JOIN = 0;
const CANCEL = 1;
/**
 * Fixed rendering: one device pixel per CSS pixel and no LCD subpixel text. No keyring,
 * as on CI, so the unencrypted-identity banner shows on every machine.
 */
const RENDERING = ['--force-device-scale-factor=1', '--disable-lcd-text', '--password-store=basic'];

const scenarios = [
  { theme: 'dark', locale: 'en' },
  { theme: 'light', locale: 'en' },
  { theme: 'dark', locale: 'pt-BR' },
  { theme: 'light', locale: 'pt-BR' },
] as const;

let server: TestServer;
let profile: string;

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
        await page.evaluate(
          (value) => localStorage.setItem('partycast.preferences', JSON.stringify(value)),
          { theme, locale },
        );
        await page.reload();
        const shot = async (name: string) => {
          // No hover state: the pointer rests in a corner of the window.
          await page.mouse.move(0, 0);
          await expect(page).toHaveScreenshot(`${name}-${theme}-${locale}.png`, {
            mask: [page.locator('.origin')],
            maskColor: '#8a80a8',
          });
        };
        const scenario = { page, app, ui: labels[locale], shot };
        await firstRun(scenario);
        await join(scenario);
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
  await expect(page.getByRole('status')).toHaveText(ui.connected);
  await shot('shell');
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
  },
} as const;
