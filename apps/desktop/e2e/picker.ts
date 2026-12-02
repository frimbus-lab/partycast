// The share picker window (main/capture.ts), as the person uses it: it opens when the app
// asks to share; after Go live it shows the share starting until the app reports it live,
// which closes it, or failed, which shows why (ADR 0036). It shares the source chosen
// there, or nothing.

import { type ElectronApplication, expect, type Page } from '@playwright/test';

import type { PickOptions } from '../src/shared/capture';
import type { ShareSettled } from '../src/shared/share-progress';

/**
 * `answer`, marked handled, for a test to await later. A test often asks the page for
 * something the picker answers only later; if a step in between fails, `withApp` closes
 * the app, and that pending call rejects with "Target page, context or browser has been
 * closed". Unhandled, that rejection is what Playwright reports, hiding the failure that
 * caused it. Awaited, it still rejects as before.
 */
export function later<T>(answer: Promise<T>): Promise<T> {
  answer.catch(() => undefined);
  return answer;
}

/** Asks the main process's picker from `page`, as the app does; awaited later. */
export function pickIn(page: Page, options: PickOptions = { audio: false }) {
  return later(page.evaluate((options) => window.partycast.capture.pick(options), options));
}

/**
 * Lists screens only, without thumbnails, when the picker asks: under Xvfb, enumerating
 * windows takes seconds and thumbnails can stall the X11 capturer, so tests that pick a
 * source keep to what capturing needs. The picker, the capture gate and the capture itself
 * stay real.
 */
export async function steadySources(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ desktopCapturer }) => {
    const list = desktopCapturer.getSources.bind(desktopCapturer);
    desktopCapturer.getSources = (options) =>
      list({ ...options, types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  });
}

/** Waits for the next window of `app`, the share picker, to load; awaited later. */
export function nextPicker(app: ElectronApplication): Promise<Page> {
  return later(
    (async () => {
      // The window opens before its page loads, so its URL is checked once it has one.
      const picker = await app.waitForEvent('window');
      await picker.waitForURL(/\/picker\.html$/);
      return picker;
    })(),
  );
}

/**
 * Presses `button` in the picker, which closes it: Cancel, or the footer's Close after a
 * failure that cannot be chosen again (names match in part, so `Cancel` finds `Cancelar`
 * too). The window may be gone before the click returns, which is no failure.
 */
export async function answerPicker(picker: Page, button: 'Cancel' | 'Close'): Promise<void> {
  const closed = picker.waitForEvent('close');
  await picker
    .getByRole('button', { name: button })
    .last()
    .click()
    .catch((error: unknown) => {
      if (!picker.isClosed()) {
        throw error;
      }
    });
  await closed;
}

/**
 * Presses Go live, and waits for the chooser to give way: to the share starting, to why it
 * failed when that comes at once, or to no window at all once a fast share is live.
 */
export async function goLive(picker: Page): Promise<void> {
  await picker.getByRole('button', { name: 'Go live' }).click();
  const chooserGone = () =>
    picker.isClosed() ||
    picker
      .locator('.picker__columns')
      .count()
      .then(
        (count) => count === 0,
        () => picker.isClosed(),
      );
  await expect.poll(chooserGone).toBe(true);
}

/** The picker's "Starting your share…" heading. */
export const startingIn = (picker: Page) =>
  picker.getByRole('heading', { name: 'Starting your share…' });

/**
 * Chooses the first screen in `picker`, and the stream quality `preset` if given (by its
 * name, such as `Maximum`), and goes live (`goLive`).
 */
export async function shareFirstScreen(picker: Page, preset?: string): Promise<void> {
  await picker.getByRole('tab', { name: /^Screens/ }).click();
  const screens = picker.getByRole('radiogroup', { name: 'Screens' });
  await screens.locator('label').first().click();
  await expect(screens.getByRole('radio').first()).toBeChecked();
  if (preset) {
    const choice = picker.getByRole('radio', { name: new RegExp(`^${preset}`) });
    await choice.check();
    await expect(picker.locator('.picker__summary')).toContainText(/ · \d+ Mbps · 1080p60$/);
  }
  await goLive(picker);
}

/**
 * Reports how the share went from `page`, as the app does: what `capture.settled`
 * answers, which after a failure is the person's next choice; awaited later.
 */
export function settle(page: Page, result: ShareSettled) {
  return later(page.evaluate((result) => window.partycast.capture.settled(result), result));
}

/** What `getDisplayMedia()` comes to in `page`: `granted`, or the error's name. */
export function displayMedia(page: Page): Promise<string> {
  return page.evaluate(() =>
    navigator.mediaDevices.getDisplayMedia({ video: true }).then(
      (stream) => {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return 'granted';
      },
      (error: Error) => error.name,
    ),
  );
}
