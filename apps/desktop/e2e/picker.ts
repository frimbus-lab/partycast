// The share picker window (main/capture.ts), as the person uses it: it opens when the app
// asks to share, and shares the source chosen there, or nothing.

import { type ElectronApplication, expect, type Page } from '@playwright/test';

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

/** Waits for the next window of `app`, the share picker, to load. */
export async function nextPicker(app: ElectronApplication): Promise<Page> {
  // The window opens before its page loads, so its URL is checked once it has one.
  const picker = await app.waitForEvent('window');
  await picker.waitForURL(/\/picker\.html$/);
  return picker;
}

/**
 * Presses `button` in the picker, which answers and closes it: the window may be gone
 * before the click returns, which is no failure.
 */
export async function answerPicker(picker: Page, button: 'Go live' | 'Cancel'): Promise<void> {
  const closed = picker.waitForEvent('close');
  await picker
    .getByRole('button', { name: button })
    .click()
    .catch((error: unknown) => {
      if (!picker.isClosed()) {
        throw error;
      }
    });
  await closed;
}

/**
 * Chooses the first screen in `picker`, and the stream quality `preset` if given (by its
 * name, such as `Maximum`), and goes live.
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
  await answerPicker(picker, 'Go live');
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
