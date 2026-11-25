import { spawn } from 'node:child_process';

import { expect, test } from '@playwright/test';

import { MAIN, removeProfile, temporaryProfile, withApp } from './support';

const FINGERPRINT = 'pc1-kzdvvj2umnduyauf35o36k6kw462mujv';
const FIRST = `partycast://amigos.example.com/i/first#${FINGERPRINT}`;
const SECOND = `partycast://localhost:8480/i/second#${FINGERPRINT}`;

let userData: string;

test.beforeEach(async () => {
  userData = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(userData);
});

/**
 * Starts a second instance on the same profile, as the OS does for a link, and waits for it
 * to exit. It gets the switches Playwright gave the first one (`--no-sandbox` on Linux).
 */
function launchSecondInstance(
  first: { executable: string; noSandbox: boolean },
  link: string,
): Promise<number | null> {
  const switches = first.noSandbox ? ['--no-sandbox'] : [];
  const args = [MAIN, ...switches, `--user-data-dir=${userData}`, link];
  const child = spawn(first.executable, args, { stdio: 'ignore' });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
}

test('keeps a link from the command line until the renderer takes it', async () => {
  const taken = await withApp(
    userData,
    (page) =>
      page.evaluate(async () => [
        await window.partycast.servers.takeInvitation(),
        await window.partycast.servers.takeInvitation(),
      ]),
    [FIRST],
  );
  expect(taken).toEqual([`https://amigos.example.com/i/first#${FINGERPRINT}`, null]);
});

test('hands a link opened by a second launch to the running app', async () => {
  await withApp(userData, async (page, app) => {
    await page.evaluate(() => {
      const links: string[] = [];
      Object.assign(window, { receivedLinks: links });
      window.partycast.servers.onInvitation((link) => links.push(link));
    });
    const first = await app.evaluate(({ app }) => ({
      executable: process.execPath,
      noSandbox: app.commandLine.hasSwitch('no-sandbox'),
    }));
    expect(await launchSecondInstance(first, SECOND)).toBe(0);
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { receivedLinks: string[] }).receivedLinks),
      )
      .toEqual([`http://localhost:8480/i/second#${FINGERPRINT}`]);
    expect(await page.evaluate(() => window.partycast.servers.takeInvitation())).toBeNull();
  });
});

test('ignores links that do not parse', async () => {
  const taken = await withApp(
    userData,
    (page) => page.evaluate(() => window.partycast.servers.takeInvitation()),
    ['partycast://amigos.example.com/i/first#pc1-NOT', 'https://amigos.example.com/i/x'],
  );
  expect(taken).toBeNull();
});
