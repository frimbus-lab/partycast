// Screen capture needs the person's choice in the main process's own picker (ADR 0008):
// without one, neither `getDisplayMedia()` nor the legacy desktop capture of
// `getUserMedia({ chromeMediaSource: 'desktop' })` gets a stream, even with a user gesture
// (Playwright evaluates with one); a choice allows exactly one capture. The page plays the
// app's part here: it captures, then reports how the share went, and the picker, open
// until then, closes or shows why (ADR 0036; share-progress.spec.ts goes further).

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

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

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

/**
 * Desktop capture the legacy way, naming a source itself, as a compromised page could:
 * `granted`, or the error's name. `withAudio` asks for the system's audio too.
 */
function legacyCapture(page: Page, source = 'screen:0:0', withAudio = false): Promise<string> {
  return page.evaluate(
    async ({ source, withAudio }) => {
      const desktop = { chromeMediaSource: 'desktop', chromeMediaSourceId: source };
      const video = { mandatory: desktop } as unknown as MediaTrackConstraints;
      const audio = withAudio
        ? ({ mandatory: { chromeMediaSource: 'desktop' } } as unknown as MediaTrackConstraints)
        : false;
      return navigator.mediaDevices.getUserMedia({ audio, video }).then(
        (stream) => {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return 'granted';
        },
        (error: Error) => error.name,
      );
    },
    { source, withAudio },
  );
}

/** The id of the first screen, as a page that guessed it would name it. */
function firstScreen(app: ElectronApplication): Promise<string> {
  return app.evaluate(async ({ desktopCapturer }) => {
    const [screen] = await desktopCapturer.getSources({ types: ['screen'] });
    return screen?.id ?? '';
  });
}

test('captures nothing until the person chooses in the picker, then once, at the preset chosen', async () => {
  await withApp(profile, async (page, app) => {
    await steadySources(app);
    expect(await legacyCapture(page)).toBe('NotAllowedError');
    expect(await displayMedia(page)).toBe('NotAllowedError');
    const opened = nextPicker(app);
    const picked = pickIn(page, { audio: true });
    const picker = await opened;
    await expect(picker.locator('html')).toHaveAttribute('lang', 'en');
    expect(await picker.evaluate(() => 'partycast' in window)).toBe(false);
    await shareFirstScreen(picker, 'Maximum');
    // For a screen, the computer's sound is chosen by default where it can be shared: on
    // Windows. One application's sound is for windows only.
    const audio = process.platform === 'win32' ? 'system' : 'none';
    expect(await picked).toEqual({ ok: true, audio, quality: 'highest' });
    expect(await displayMedia(page)).toBe('granted');
    expect(await displayMedia(page)).toBe('NotAllowedError');
    expect(await legacyCapture(page)).toBe('NotAllowedError');
    // Still open, starting, until the page reports the share live; then it closes.
    await expect(startingIn(picker)).toBeVisible();
    const closed = picker.waitForEvent('close');
    expect(await settle(page, { ok: true })).toBeNull();
    await closed;
    // The preset is remembered: the next picker starts at it.
    const again = nextPicker(app);
    const cancelled = pickIn(page);
    const next = await again;
    await expect(next.getByRole('radio', { name: /^Maximum/ })).toBeChecked();
    await answerPicker(next, 'Cancel');
    expect(await cancelled).toEqual({ ok: false, reason: 'cancelled' });
  });
});

test('captures nothing when the picker is cancelled or closed', async () => {
  await withApp(profile, async (page, app) => {
    await steadySources(app);
    let opened = nextPicker(app);
    let picked = pickIn(page);
    await answerPicker(await opened, 'Cancel');
    expect(await picked).toEqual({ ok: false, reason: 'cancelled' });
    opened = nextPicker(app);
    picked = pickIn(page);
    await (await opened).close();
    expect(await picked).toEqual({ ok: false, reason: 'cancelled' });
    expect(await displayMedia(page)).toBe('NotAllowedError');
  });
});

// What gate.ts leaves open: the permission request does not name its source, so while a
// choice waits, the legacy call can spend its one capture on another source. Audio stays
// refused unless chosen, and the person's own share then fails, since the capture is spent.
test('lets a waiting choice be spent once, by the legacy call, without audio', async () => {
  await withApp(profile, async (page, app) => {
    await steadySources(app);
    const screen = await firstScreen(app);
    const opened = nextPicker(app);
    const picked = pickIn(page);
    const picker = await opened;
    await shareFirstScreen(picker);
    expect(await picked).toEqual({ ok: true, audio: 'none', quality: 'standard' });
    expect(await legacyCapture(page, screen, true)).toBe('NotAllowedError');
    expect(await legacyCapture(page, screen)).toBe('granted');
    expect(await displayMedia(page)).toBe('NotAllowedError');
    expect(await legacyCapture(page, screen)).toBe('NotAllowedError');
    // Nor can it claim the share it spent that capture on went live: the picker waits on.
    expect(await settle(page, { ok: true })).toBeNull();
    await expect(startingIn(picker)).toBeVisible();
    await answerPicker(picker, 'Cancel');
  });
});

// One application's sound (ADR 0027): the page can open only what the picker chose, and
// these runs have no capture helper (Linux has no process loopback; the Windows job
// builds none), so the picker shows the option disabled with the reason.
test('opens no application sound the picker did not choose, and says why it cannot', async () => {
  await withApp(profile, async (page, app) => {
    await steadySources(app);
    expect(await page.evaluate(() => window.partycast.appAudio.open())).toEqual({
      ok: false,
      reason: 'notChosen',
    });
    const opened = nextPicker(app);
    const picked = pickIn(page, { audio: true });
    const picker = await opened;
    const only = picker.getByRole('radio', { name: /^Only this application/ });
    await expect(only).toBeDisabled();
    const reason = process.platform === 'win32' ? /capture helper/ : /Windows only/;
    await expect(picker.locator('label', { has: only })).toContainText(reason);
    await answerPicker(picker, 'Cancel');
    expect(await picked).toEqual({ ok: false, reason: 'cancelled' });
    expect(await page.evaluate(() => window.partycast.appAudio.open())).toEqual({
      ok: false,
      reason: 'notChosen',
    });
  });
});
