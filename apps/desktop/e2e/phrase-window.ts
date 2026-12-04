// Driving the recovery phrase's secure window (ADR 0033) from the end-to-end tests, as a
// person would: reading the words off the screen, typing three of them back, typing the
// twelve to recover. The words stay in the test's memory; nothing here prints them.

import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { type ElectronApplication, expect, type Locator, type Page } from '@playwright/test';

import { crash, restart } from './server-process';

/** Starts a flow from the main window and resolves the secure window it opens. */
export async function openPhraseWindow(
  app: ElectronApplication,
  page: Page,
  flow: 'create' | 'recover' | 'check',
): Promise<{ secure: Page; outcome: Promise<string> }> {
  const opened = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('/phrase.html') });
  const outcome = page.evaluate((name) => window.partycast.recoveryPhrase[name](), flow);
  return { secure: await opened, outcome };
}

/** Clicks `button`, a screen's way into a flow, and resolves the secure window it opens. */
export async function phraseWindowFrom(app: ElectronApplication, button: Locator): Promise<Page> {
  const opened = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('/phrase.html') });
  await button.click();
  return opened;
}

/** Reads the twelve words shown, then types back the three the window asks for. */
export async function writeDown(secure: Page): Promise<string[]> {
  const words = await secure.locator('.phrase__text').allTextContents();
  expect(words).toHaveLength(12);
  await secure.getByRole('button', { name: 'I wrote them down' }).click();
  const fields = secure.locator('.phrase__field');
  await expect(fields).toHaveCount(3);
  for (const field of await fields.all()) {
    const number = Number(/\d+/.exec((await field.locator('label').textContent()) ?? '')?.[0]);
    await field.locator('input').fill(words[number - 1] ?? '');
  }
  await secure.getByRole('button', { name: 'Check' }).click();
  return words;
}

/** Makes a phrase from the intro, and resolves its words once the window says it is ready. */
export async function makePhrase(secure: Page): Promise<string[]> {
  await secure.getByRole('button', { name: 'Show my words' }).click();
  const words = await writeDown(secure);
  await expect(secure.getByRole('heading', { name: 'Your phrase is ready' })).toBeVisible({
    timeout: 30_000,
  });
  return words;
}

/** Types the words and the address to recover, other devices signed out by default. */
export async function typeToRecover(secure: Page, words: readonly string[], address: string) {
  await secure.getByLabel('Word 1', { exact: true }).fill(words.join(' '));
  await secure.getByLabel(/Address or invitation link/).fill(address);
  await expect(secure.getByRole('checkbox', { name: /Sign out my other devices/ })).toBeChecked();
  await secure.getByRole('button', { name: 'Recover' }).click();
}

/** Each server's phrase as the main window's status reports it, by name. */
export function phraseStates(page: Page) {
  return page.evaluate(async () => {
    const status = await window.partycast.recoveryPhrase.status();
    return status.servers.map((server) => [server.name, server.phrase.state]);
  });
}

/**
 * Makes every member key of the script's server eight days old, as if the person had
 * linked their devices a week ago, so a second device may approve a first phrase (chat.md
 * §14). The server is stopped meanwhile and started again on the same data.
 */
export async function ageKeys(): Promise<void> {
  await crash();
  const database = new DatabaseSync(join(process.env.PARTYCAST_DATA_DIR ?? '', 'partycast.db'));
  try {
    database.exec('UPDATE member_keys SET added_at = added_at - 8 * 86400');
  } finally {
    database.close();
  }
  await restart();
}
