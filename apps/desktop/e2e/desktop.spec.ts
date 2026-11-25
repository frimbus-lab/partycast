import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { _electron as electron, expect, type Page, test } from '@playwright/test';

const MAIN = join(import.meta.dirname, '../out/main/index.js');
const SERVER_A = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';
const SERVER_B = `pc1-${'a'.repeat(32)}`;

let userData: string;

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'partycast-e2e-'));
});

test.afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

async function withApp<T>(run: (page: Page) => Promise<T>): Promise<T> {
  const app = await electron.launch({ args: [MAIN, `--user-data-dir=${userData}`] });
  try {
    return await run(await app.firstWindow());
  } finally {
    await app.close();
  }
}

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

test('rejects malformed fingerprints', async () => {
  await withApp(async (page) => {
    await expect(memberKey(page, 'pc1-NOT-A-FINGERPRINT')).rejects.toThrow();
  });
});

test('isolates the renderer from Node.js and the network', async () => {
  await withApp(async (page) => {
    await expect(page.getByRole('heading', { name: 'PartyCast' })).toBeVisible();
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
