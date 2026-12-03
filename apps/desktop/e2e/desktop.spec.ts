import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Page, test } from '@playwright/test';

import { removeProfile, temporaryProfile, withApp as withAppOn } from './support';

const SERVER_A = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';
const SERVER_B = `pc1-${'a'.repeat(32)}`;

let userData: string;

test.beforeEach(async () => {
  userData = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(userData);
});

const withApp = <T>(run: (page: Page) => Promise<T>) => withAppOn(userData, run);

const memberKey = (page: Page, fingerprint: string) =>
  page.evaluate((fp) => window.partycast.identity.memberPublicKey(fp), fingerprint);

test('keeps one device identity across restarts, with a distinct key per server', async () => {
  const first = await withApp(async (page) => ({
    a: await memberKey(page, SERVER_A),
    b: await memberKey(page, SERVER_B),
    status: await page.evaluate(() => window.partycast.identity.status()),
  }));
  const again = await withApp((page) => memberKey(page, SERVER_A));

  expect(first.a).toMatch(/^ed25519:[A-Za-z0-9_-]{43}$/);
  expect(first.b).not.toBe(first.a);
  expect(again).toBe(first.a);

  const stored = JSON.parse(await readFile(join(userData, 'device-seed.json'), 'utf8'));
  expect(stored.protection).toBe(first.status.protection);
  const expected = process.env.PARTYCAST_EXPECT_SEED_PROTECTION;
  if (expected) {
    expect(first.status.protection).toBe(expected);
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

test('rejects malformed fingerprints', async () => {
  await withApp(async (page) => {
    await expect(memberKey(page, 'pc1-NOT-A-FINGERPRINT')).rejects.toThrow();
  });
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
