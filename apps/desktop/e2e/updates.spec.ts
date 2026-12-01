// Updating at launch, as Discord does (ADR 0014), against the fake release feed that
// unpackaged builds take from PARTYCAST_TEST_UPDATES: the updater window comes first, and
// the app opens when there is nothing newer, when the check fails or hangs, and, after a
// failed install, without trying that release again.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Page,
  test,
} from '@playwright/test';

import type { TestScenario } from '../src/main/updates/fake';
import { MAIN, removeProfile, temporaryProfile } from './support';

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

function launch(scenario?: TestScenario) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && entry[0] !== 'PARTYCAST_TEST_UPDATES',
    ),
  );
  return electron.launch({
    args: [MAIN, `--user-data-dir=${profile}`],
    env: scenario ? { ...env, PARTYCAST_TEST_UPDATES: scenario } : env,
  });
}

/** The window whose page is `file` (`updater.html` or `index.html`), once it opens. */
async function windowOf(app: ElectronApplication, file: string): Promise<Page> {
  const opened = () => app.windows().find((page) => page.url().endsWith(`/${file}`));
  await expect.poll(opened, { timeout: 30_000 }).toBeDefined();
  return opened() as Page;
}

async function opensTheApp(app: ElectronApplication): Promise<Page> {
  const page = await windowOf(app, 'index.html');
  await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
  await expect.poll(() => app.windows().length).toBe(1);
  return page;
}

const status = (page: Page) => page.evaluate(() => window.partycast.updates.status());

// The launch window of this scenario lives too briefly to catch; the record shows the
// check ran, which only the launch does this early.
test('checks first, then opens the app when it is up to date', async () => {
  const app = await launch('none');
  try {
    const page = await opensTheApp(app);
    expect(await status(page)).toMatchObject({ mode: 'automatic', phase: 'upToDate' });
    const record = JSON.parse(await readFile(join(profile, 'updates.json'), 'utf8'));
    expect(record.checkedAt).toBeGreaterThan(0);
  } finally {
    await app.close();
  }
});

test('opens the app when the check fails, as offline', async () => {
  const app = await launch('offline');
  try {
    const page = await opensTheApp(app);
    expect(await status(page)).toMatchObject({ phase: 'idle', problem: 'check' });
  } finally {
    await app.close();
  }
});

test('opens the app once the check takes too long', async () => {
  const app = await launch('hang');
  try {
    const started = Date.now();
    const updater = await windowOf(app, 'updater.html');
    await expect(updater.getByRole('status')).toHaveText('Checking for updates…');
    await expect(updater.getByText('PartyCast', { exact: true })).toBeVisible();
    const page = await opensTheApp(app);
    expect(Date.now() - started).toBeGreaterThan(5_000);
    expect((await status(page)).phase).toBe('checking');
  } finally {
    await app.close();
  }
});

test('installs a newer release, and never retries one that did not install', async () => {
  const first = await launch('available');
  // The launch window lives only while the fake release downloads, a few hundred
  // milliseconds, so polling for it or its status races the quit (UpdaterScreen.test.tsx
  // covers what it shows). The record proves the install was tried before quitting.
  await first.waitForEvent('close');
  const record = JSON.parse(await readFile(join(profile, 'updates.json'), 'utf8'));
  expect(record.attempted).toBe('99.0.0');
  // Still this version: the install did not happen. The next launch must not loop.
  const again = await launch('available');
  try {
    const page = await opensTheApp(again);
    expect(await status(page)).toMatchObject({ phase: 'available', latest: '99.0.0' });
    await expect(page.getByRole('button', { name: 'Update available' })).toBeVisible();
  } finally {
    await again.close();
  }
});

test('opens the app when the install fails, with the update ready for another try', async () => {
  const app = await launch('install-fails');
  try {
    const page = await opensTheApp(app);
    expect(await status(page)).toMatchObject({
      phase: 'ready',
      latest: '99.0.0',
      problem: 'install',
    });
    await expect(page.getByRole('button', { name: 'Restart to update' })).toBeVisible();
  } finally {
    await app.close();
  }
});

test('with automatic updates off, opens at once and only checks later', async () => {
  const setUp = await launch('none');
  const page = await opensTheApp(setUp);
  await page.evaluate(() => window.partycast.settings.change({ updates: { automatic: false } }));
  await setUp.close();
  const app = await launch('available');
  try {
    expect((await app.firstWindow()).url()).toMatch(/\/index\.html$/);
    const opened = await opensTheApp(app);
    expect((await status(opened)).phase).toBe('idle');
    await opened.evaluate(() => window.partycast.updates.check());
    expect(await status(opened)).toMatchObject({ phase: 'available', latest: '99.0.0' });
  } finally {
    await app.close();
  }
});

test('does nothing in development builds', async () => {
  const app = await launch();
  try {
    const page = await opensTheApp(app);
    const { version } = JSON.parse(
      await readFile(join(import.meta.dirname, '../package.json'), 'utf8'),
    );
    expect(await status(page)).toMatchObject({ version, mode: 'none', phase: 'idle' });
    await page.evaluate(() => window.partycast.updates.check());
    expect((await status(page)).phase).toBe('idle');
  } finally {
    await app.close();
  }
});
