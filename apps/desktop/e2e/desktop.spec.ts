import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { removeProfile, temporaryProfile, withApp as withAppOn } from './support';

let userData: string;

test.beforeEach(async () => {
  userData = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(userData);
});

const withApp = <T>(run: (page: Page) => Promise<T>) => withAppOn(userData, run);

test('keeps one device identity across restarts', async () => {
  const seedFile = join(userData, 'device-seed.json');
  const status = (page: Page) => page.evaluate(() => window.partycast.identity.status());
  const first = await withApp(status);
  const stored = await readFile(seedFile, 'utf8');
  const again = await withApp(status);

  // A seed the app could not read back would be replaced, and the file with it.
  expect(await readFile(seedFile, 'utf8')).toBe(stored);
  expect(again).toEqual(first);
  expect(JSON.parse(stored).protection).toBe(first.protection);
  const expected = process.env.PARTYCAST_EXPECT_SEED_PROTECTION;
  if (expected) {
    expect(first.protection).toBe(expected);
  }
});

test('keeps a device directory, and lists this device without its device id', async () => {
  const listed = await withApp((page) => page.evaluate(() => window.partycast.devices.list()));
  expect(listed.devices).toEqual([expect.objectContaining({ current: true, servers: [] })]);
  const directory = JSON.parse(await readFile(join(userData, 'devices.json'), 'utf8'));
  expect(directory).toMatchObject({ version: 1, siblings: [] });
  // The device id and sibling keys are the same on every server: never in the renderer.
  const shown = JSON.stringify(listed);
  for (const secret of [directory.self.deviceId, directory.self.signKey, directory.self.boxKey]) {
    expect(shown).not.toContain(secret);
  }
  const again = await withApp((page) => page.evaluate(() => window.partycast.devices.list()));
  expect(JSON.parse(await readFile(join(userData, 'devices.json'), 'utf8'))).toEqual(directory);
  expect(again.devices).toHaveLength(1);
});

test('isolates the renderer from Node.js and the network', async () => {
  await withApp(async (page) => {
    await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
    expect(await page.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe(
      'undefined',
    );
    const outbound = await page.evaluate(() =>
      fetch('https://example.com').then(
        () => 'reached',
        () => 'blocked',
      ),
    );
    expect(outbound).toBe('blocked');
  });
});

test('denies the renderer the clipboard, which only the main process writes', async () => {
  await withApp(async (page) => {
    await expect(page.getByRole('heading', { name: 'Got an invitation?' })).toBeVisible();
    await page.bringToFront();
    const outcome = (action: 'write' | 'read') =>
      page.evaluate((action) => {
        const attempt =
          action === 'write'
            ? navigator.clipboard.writeText('overwritten')
            : navigator.clipboard.readText();
        return attempt.then(
          () => 'allowed',
          (error: unknown) => (error instanceof DOMException ? error.name : 'rejected'),
        );
      }, action);
    expect(await outcome('write')).toBe('NotAllowedError');
    expect(await outcome('read')).toBe('NotAllowedError');
  });
});
