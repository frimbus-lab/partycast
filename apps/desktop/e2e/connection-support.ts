// Shared by the connection suites: the banner, a log of every banner the page showed (so
// a test can say none appeared), and a record of anything that could interrupt the person:
// system notifications and native dialogs.

import type { ElectronApplication, Page } from '@playwright/test';
import type { Notification } from 'electron';

export const banner = (page: Page) => page.locator('.connection-banner');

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
