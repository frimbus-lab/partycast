// Shared by the connection suites: the banner, a log of every banner the page showed (so
// a test can say none appeared), and a record of anything that could interrupt the person:
// system notifications and native dialogs.

import { type ElectronApplication, expect, type Page } from '@playwright/test';
import type { Notification } from 'electron';

export const banner = (page: Page) => page.locator('.connection-banner');

/**
 * Stops the page's clock, which `page.clock.install()` must have replaced before the
 * outage began, once the banner counts down to the next attempt. No attempt is then under
 * way and none can start, so until `page.clock.resume()` only "Retry now" reconnects.
 * Otherwise an automatic attempt can reconnect first and take the button away.
 */
export async function holdAutomaticAttempts(page: Page): Promise<void> {
  // Pausing never moves the clock back, so it stops a moment ahead of the page's time.
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1_000);
  // The countdown has a number of seconds in it; "Trying again…" does not.
  await expect(banner(page).locator('.connection-banner__retry')).toHaveText(/\d/);
}

/** Starts recording each banner text the page shows, with when it appeared. */
export function recordBanners(page: Page): Promise<void> {
  return page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { bannerLog: seen });
    new MutationObserver(() => {
      const text = document.querySelector('.connection-banner')?.textContent;
      if (text && seen.at(-1) !== text) {
        seen.push(text);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}

export function bannersSeen(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { bannerLog?: string[] }).bannerLog ?? []);
}

/** Records every notification and native dialog the main process would show from now on. */
export function recordInterruptions(app: ElectronApplication): Promise<void> {
  return app.evaluate(({ dialog, Notification }) => {
    const shown: string[] = [];
    Object.assign(globalThis, { interruptions: shown });
    Notification.isSupported = () => true;
    Notification.prototype.show = function show(this: Notification) {
      shown.push(`notification: ${this.title}`);
    };
    dialog.showMessageBox = (async (...args: unknown[]) => {
      shown.push(`dialog: ${(args.at(-1) as { message: string }).message}`);
      return { response: 1, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
    dialog.showErrorBox = (title: string) => {
      shown.push(`error box: ${title}`);
    };
  });
}

export function interruptions(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as { interruptions?: string[] }).interruptions ?? []);
}
