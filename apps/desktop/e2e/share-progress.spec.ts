// The share picker after Go live (ADR 0036), with the real main process, picker window and
// capture gate; the page plays the app's part, capturing and reporting how the share went.
// The picker stays open, starting, until a report: live closes it; a failure shows why and
// leaves nothing to capture until the person chooses again; Cancel calls the share off; and
// it closes by itself when nothing reports in time, or the page that started it goes.
// share.livekit.spec.ts shows the same with the real voice session and LiveKit.

import { expect, type Page, test } from '@playwright/test';

import {
  answerPicker,
  displayMedia,
  nextPicker,
  pickIn,
  settle,
  shareFirstScreen,
  startingIn,
  steadySources,
} from './picker';
import { removeProfile, temporaryProfile, withApp } from './support';

// macOS requires a Screen Recording grant that CI machines cannot give.
test.skip(process.platform === 'darwin', 'screen capture needs a manual permission grant');

declare global {
  interface Window {
    /** Each share the main process called off, recorded by `recordAbandoned`. */
    abandonedShares?: string[];
  }
}

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

/** Records why the main process calls off a share the page is starting. */
async function recordAbandoned(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.abandonedShares = [];
    window.partycast.capture.onAbandoned((reason) => window.abandonedShares?.push(reason));
  });
}

const abandoned = (page: Page) => page.evaluate(() => window.abandonedShares ?? []);

/** Opens the picker from `page` and goes live on the first screen; returns the picker. */
async function startSharing(page: Page, app: Parameters<typeof nextPicker>[0]) {
  const opened = nextPicker(app);
  const picked = pickIn(page);
  const picker = await opened;
  await shareFirstScreen(picker);
  expect(await picked).toMatchObject({ ok: true });
  await expect(startingIn(picker)).toBeVisible();
  return picker;
}

test('shows why a share failed, captures nothing meanwhile, and shares a fresh choice', async () => {
  await withApp(profile, async (page, app) => {
    await steadySources(app);
    const picker = await startSharing(page, app);
    expect(await displayMedia(page)).toBe('granted');
    // The source went away after it was captured: the picker says so, and stays open.
    const next = settle(page, { ok: false, reason: 'sourceGone' });
    const alert = picker.getByRole('alert');
    await expect(alert).toContainText('The window you chose closed before it could be shared.');
    const again = picker.getByRole('button', { name: 'Choose again' });
    await expect(again).toBeFocused();
    // Nothing the person chose is left to capture while the reason shows.
    expect(await displayMedia(page)).toBe('NotAllowedError');
    await again.press('Enter');
    await expect(picker.getByRole('radiogroup').first()).toBeVisible();
    expect(await displayMedia(page)).toBe('NotAllowedError');
    await shareFirstScreen(picker);
    expect(await next).toEqual({ ok: true, audio: 'none', quality: 'standard' });
    expect(await displayMedia(page)).toBe('granted');
    expect(await displayMedia(page)).toBe('NotAllowedError');
    const closed = picker.waitForEvent('close');
    expect(await settle(page, { ok: true })).toBeNull();
    await closed;
  });
});

test('calls the share off when the person cancels it while it starts', async () => {
  await withApp(profile, async (page, app) => {
    await steadySources(app);
    await recordAbandoned(page);
    const picker = await startSharing(page, app);
    await expect(picker.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await answerPicker(picker, 'Cancel');
    await expect.poll(() => abandoned(page)).toEqual(['cancelled']);
    expect(await displayMedia(page)).toBe('NotAllowedError');
    expect(await settle(page, { ok: false, reason: 'publish' })).toBeNull();
  });
});

test('closes by itself, and calls the share off, when the app never reports', async () => {
  // Unpackaged builds let a test shorten the 30-second wait (main/sharing.ts).
  process.env.PARTYCAST_SHARE_START_TIMEOUT_MS = '2000';
  try {
    await withApp(profile, async (page, app) => {
      await steadySources(app);
      await recordAbandoned(page);
      const picker = await startSharing(page, app);
      await picker.waitForEvent('close', { timeout: 15_000 });
      expect(await abandoned(page)).toEqual(['timeout']);
      expect(await displayMedia(page)).toBe('NotAllowedError');
      expect(await settle(page, { ok: true })).toBeNull();
    });
  } finally {
    delete process.env.PARTYCAST_SHARE_START_TIMEOUT_MS;
  }
});

test('takes no report it cannot trust, and closes when its page reloads', async () => {
  await withApp(profile, async (page, app) => {
    await steadySources(app);
    expect(await settle(page, { ok: true })).toBeNull();
    const picker = await startSharing(page, app);
    const malformed = [{ ok: false, reason: 'You won a prize! Visit evil.example' }, { ok: 'yes' }];
    for (const result of malformed) {
      const refused = await page.evaluate(
        (result) =>
          window.partycast.capture.settled(result as never).then(
            () => 'taken',
            (error: Error) => error.message,
          ),
        result,
      );
      expect(refused).toContain('known reason');
    }
    // Live for a share never captured counts for nothing; the picker waits on.
    expect(await settle(page, { ok: true })).toBeNull();
    await expect(startingIn(picker)).toBeVisible();
    await expect(picker.getByText('evil.example')).toHaveCount(0);
    const closed = picker.waitForEvent('close');
    await page.reload();
    await closed;
    expect(await displayMedia(page)).toBe('NotAllowedError');
  });
});
