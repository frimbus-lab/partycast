// Visual scenarios of the voice view and the share picker, in both themes and both
// locales. The voice view is the developer-only check (dev/VoiceViewCheck.tsx): the real
// view and voice session over a demo room whose videos are stills, so it needs no LiveKit.
// The picker is the main process's own window, asked for through the bridge, listing a
// fixed set of sources. Rendering is fixed as in visual.spec.ts.

import { type ElectronApplication, expect, type Page, test } from '@playwright/test';

import { answerPicker, nextPicker } from './picker';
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
        await showCheck(page, 'streams');
        await expect(page.locator('.stream-bar__signal[data-level="good"]')).toHaveCount(1);
        await shot('voice-streams');
        await sharePicker(page, app, scenario);
      },
      RENDERING,
    );
  });
}

/** Opens the voice view check at `scenario`, once every video shows its still. */
async function showCheck(page: Page, scenario: 'people' | 'streams'): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, `#/dev/voice-view/${scenario}`);
  await expect(page.locator('.voice-view')).toHaveAttribute('data-layout', scenario);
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

/** The picker as it opens, then with a game, Maximum and the summary chosen; cancelled. */
async function sharePicker(page: Page, app: ElectronApplication, scenario: VisualScenario) {
  await fixedSources(app);
  const opened = nextPicker(app);
  const picked = page.evaluate(() => window.partycast.capture.pick({ audio: true }));
  const picker = await opened;
  const shot = screenshotter(picker, scenario);
  await expect(picker.getByRole('radiogroup').first()).toBeVisible();
  await shot('share-picker');
  await picker.getByRole('radio').first().check();
  await picker.getByRole('radio').last().check();
  await expect(picker.locator('.picker__summary')).toContainText('Hades II · 20 Mbps · 1080p60');
  await shot('share-picker-chosen');
  await answerPicker(picker, 'Cancel');
  expect(await picked).toEqual({ ok: false, reason: 'cancelled' });
}
