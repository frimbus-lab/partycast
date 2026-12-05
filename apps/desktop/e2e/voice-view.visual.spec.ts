// Visual scenarios of the voice view and the share picker, in both themes and both
// locales. The voice view is the developer-only check (dev/VoiceViewCheck.tsx): the real
// view and voice session over a demo room whose videos are stills, so it needs no LiveKit.
// The picker is the main process's own window, asked for through the bridge, listing a
// fixed set of sources. Rendering is fixed as in visual.spec.ts.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { answerPicker, nextPicker, pickIn, settle } from './picker';
import { removeProfile, temporaryProfile, withApp } from './support';
import {
  applyScenario,
  RENDERING,
  scenarios,
  screenshotter,
  type VisualScenario,
} from './visual-support';

test.skip(process.platform !== 'linux', 'baselines are rendered on Linux');

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

for (const scenario of scenarios) {
  test(`the voice view and the share picker (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        await applyScenario(page, scenario);
        const shot = screenshotter(page, scenario);
        await showCheck(page, 'people');
        await shot('voice-people');
        await showCheck(page, 'reconnecting');
        await shot('voice-reconnecting');
        await showCheck(page, 'share-health');
        await expect(page.locator('.voice-panel__health')).not.toBeEmpty();
        await shot('voice-share-health');
        await showCheck(page, 'streams');
        await expect(page.locator('.stream-bar__signal[data-level="good"]')).toHaveCount(1);
        await shot('voice-streams');
        await sharePicker(page, app, scenario);
      },
      RENDERING,
    );
  });
}

/**
 * The layouts of streams, which do not change with the theme or language: grids of two to
 * four, focus on the first and the second of three, and both on a narrow and an
 * ultrawide stage.
 */
test('the layouts of streams (classic, en)', async () => {
  const scenario = scenarios[0];
  await withApp(
    profile,
    async (page, app) => {
      await applyScenario(page, scenario);
      const shot = screenshotter(page, scenario);
      for (const name of ['grid-2', 'grid-3', 'grid-4', 'focus-second'] as const) {
        await showCheck(page, name);
        await shot(`voice-${name}`);
      }
      await deviceMenu(page);
      await shot('voice-device-menu');
      await closeMenu(page);
      await resize(app, { width: 900, height: 1000 });
      await shot('voice-focus-second-narrow');
      await showCheck(page, 'grid-3');
      await shot('voice-grid-3-narrow');
      await resize(app, { width: 2400, height: 700 });
      await showCheck(page, 'streams');
      await shot('voice-streams-ultrawide');
      await showCheck(page, 'grid-4');
      await shot('voice-grid-4-ultrawide');
      await resize(app, { width: 1280, height: 800 });
      await showCheck(page, 'shapes');
      await shot('voice-shapes');
      await expectWholePictures(page);
    },
    RENDERING,
  );
});

/** Ultrawide and tall shares, each shown whole: as tiles, focused, and in full screen. */
async function expectWholePictures(page: Page): Promise<void> {
  const fits = () =>
    page.$$eval('.stream-tile__video', (videos) =>
      videos.map((video) => getComputedStyle(video).objectFit),
    );
  expect(await fits()).toEqual(['contain', 'contain']);
  await page.getByRole('button', { name: 'Focus on Bruno’s screen' }).click();
  await expect(page.locator('.stream-tile[data-layout="focused"]')).toHaveCount(1);
  expect(await fits()).toEqual(['contain', 'contain']);
  await page.getByRole('button', { name: 'Watch Bruno’s screen full screen' }).click();
  const fullscreen = () =>
    page.evaluate(() => document.fullscreenElement?.getAttribute('data-video') ?? '');
  await expect.poll(fullscreen).toBe('screen:2');
  const video = page.locator('.stream-tile:fullscreen .stream-tile__video');
  expect(await video.evaluate((element) => getComputedStyle(element).objectFit)).toBe('contain');
  await page.getByRole('button', { name: 'Leave full screen' }).click();
  await expect.poll(fullscreen).toBe('');
}

/** The dock's microphone menu, open. */
async function deviceMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Choose a microphone' }).click();
  await expect(page.getByRole('menu', { name: 'Choose a microphone' })).toBeVisible();
}

/** Closes a menu, and takes focus off the button it returns to, and so its tooltip. */
async function closeMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** Sizes the app's window, and waits for the page to take it. */
async function resize(app: ElectronApplication, size: { width: number; height: number }) {
  await app.evaluate(({ BrowserWindow }, { width, height }) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(width, height);
  }, size);
  const page = await app.firstWindow();
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(size.width);
}

type CheckScenario =
  | 'people'
  | 'reconnecting'
  | 'share-health'
  | 'shapes'
  | 'streams'
  | 'focus-second'
  | 'grid-2'
  | 'grid-3'
  | 'grid-4';

/** Opens the voice view check at `scenario`, once every video shows its still. */
async function showCheck(page: Page, scenario: CheckScenario): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, `#/dev/voice-view/${scenario}`);
  const streaming = !['people', 'reconnecting', 'share-health'].includes(scenario);
  const view = page.locator(`.voice-view-check[data-scenario="${scenario}"] .voice-view`);
  await expect(view).toHaveAttribute('data-layout', streaming ? 'streams' : 'people');
  await expect(page.locator('.watch-video--screen').first()).toBeVisible();
  await expect
    .poll(() =>
      page.$$eval('video', (videos) =>
        videos.every((video) => (video as HTMLVideoElement).videoWidth > 0),
      ),
    )
    .toBe(true);
}

/**
 * Lists a game, an editor and a screen, each with a still thumbnail and the windows with
 * an icon, in place of what the system has, which differs on every machine.
 */
async function fixedSources(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ desktopCapturer, nativeImage }) => {
    const image = (width: number, height: number, rgb: readonly number[]) => {
      const pixels = Buffer.alloc(width * height * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels.set([rgb[2] ?? 0, rgb[1] ?? 0, rgb[0] ?? 0, 255], i);
      }
      return nativeImage.createFromBitmap(pixels, { width, height });
    };
    const source = (id: string, name: string, rgb: readonly number[], icon: boolean) => ({
      id,
      name,
      display_id: '',
      thumbnail: image(320, 180, rgb),
      appIcon: icon
        ? image(32, 32, [rgb[2] ?? 0, rgb[0] ?? 0, rgb[1] ?? 0])
        : nativeImage.createEmpty(),
    });
    const sources = [
      source('window:101:0', 'Hades II', [96, 44, 120], true),
      source('window:102:0', 'Notes', [40, 90, 120], true),
      source('screen:0:0', 'Entire screen', [30, 60, 50], false),
    ];
    desktopCapturer.getSources = () => Promise.resolve(sources as never);
  });
}

/**
 * The picker as it opens, then with a game, Maximum and the summary chosen; after Go live,
 * the share starting, and then why it failed (ADR 0036); cancelled.
 */
async function sharePicker(page: Page, app: ElectronApplication, scenario: VisualScenario) {
  await fixedSources(app);
  const opened = nextPicker(app);
  const picked = pickIn(page, { audio: true });
  const picker = await opened;
  const shot = screenshotter(picker, scenario);
  await expect(picker.getByRole('radiogroup').first()).toBeVisible();
  // Armed: the picker takes no choice for its first half second, and looks it.
  await expect(picker.locator('.picker__share')).toBeEnabled();
  await shot('share-picker');
  await picker.getByRole('radio').first().check();
  await picker.getByRole('radio').last().check();
  await expect(picker.locator('.picker__summary')).toContainText('Hades II · 20 Mbps · 1080p60');
  await shot('share-picker-chosen');
  await picker.locator('.picker__share').click();
  expect(await picked).toMatchObject({ ok: true, quality: 'highest' });
  await expect(picker.locator('.picker__status')).toBeVisible();
  await shot('share-picker-starting');
  const next = settle(page, { ok: false, reason: 'sourceGone' });
  await expect(picker.getByRole('alert')).toBeVisible();
  await shot('share-picker-failed');
  await answerPicker(picker, 'Cancel');
  expect(await next).toEqual({ ok: false, reason: 'cancelled' });
}
