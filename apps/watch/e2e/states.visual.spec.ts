// Screenshots of every state in English with a dark colour scheme and in Brazilian
// Portuguese with a light one, a few in the other pairings, and a phone held either way.
// The stream's picture is hidden while shooting: the double draws it, and the page around
// it, with the words over it, is what these compare. Baselines live in e2e/__screenshots__; `-- --update-snapshots` rewrites
// them (Chromium on Linux).

import { expect, type Page, test } from '@playwright/test';

import {
  answerTokens,
  CODE,
  fake,
  fakeLiveKit,
  granted,
  HOLD,
  refused,
  type TokenAnswer,
} from './support';

type Scene = (page: Page) => Promise<void>;

/** Opens the link and presses "Watch", in whatever language the page speaks. */
async function watch(page: Page, answers: readonly (TokenAnswer | typeof HOLD)[], picture = true) {
  await fakeLiveKit(page, { still: true, picture });
  await answerTokens(page, answers);
  await page.goto(`/watch#${CODE}`);
  await page.locator('#name').fill('Ana');
  await page.locator('#watch').click();
}

/** Waits until a token failure is shown, past "Connecting…". */
async function failed(page: Page, answer: TokenAnswer) {
  await watch(page, [answer]);
  await expect(page.locator('#card-title')).not.toHaveText(/^(Connecting|Conectando)/);
}

const onStage = (page: Page) => expect(page.locator('#stage')).toBeVisible();

/**
 * Waits until the guest sees the picture: in the room, on the stage, with the overlay gone.
 * The overlay alone is no sign: it is hidden inside the hidden stage while connecting, and
 * the room's events before the guest is in it change nothing on the page.
 */
async function watchingNow(page: Page) {
  await onStage(page);
  await expect(page.locator('#status')).toHaveText(/^(Watching|Assistindo)/);
  await expect(page.locator('#overlay')).toBeHidden();
}

const SCENES: Record<string, Scene> = {
  invalid: (page) => page.goto('/watch').then(() => undefined),
  name: (page) => page.goto(`/watch#${CODE}`).then(() => undefined),
  'name-refused': async (page) => {
    await watch(page, [refused(400, 'bad_request')]);
    await expect(page.locator('#name-error')).toBeVisible();
  },
  connecting: async (page) => {
    await watch(page, [HOLD]);
    await expect(page.locator('#card-body')).not.toBeEmpty();
  },
  unknown: (page) => failed(page, refused(404, 'not_found')),
  full: (page) => failed(page, refused(409, 'watch_full')),
  disabled: (page) => failed(page, refused(403, 'feature_disabled')),
  limited: (page) => failed(page, refused(429, 'rate_limited')),
  unreachable: (page) => failed(page, refused(500, 'internal')),
  waiting: async (page) => {
    await watch(page, [granted()], false);
    await expect(page.locator('#overlay')).toBeVisible();
  },
  watching: async (page) => {
    await watch(page, [granted()]);
    await watchingNow(page);
  },
  paused: async (page) => {
    await watch(page, [granted()]);
    await watchingNow(page);
    await fake(page).emit({ type: 'picture', present: false });
    await expect(page.locator('#overlay')).toBeVisible();
  },
  reconnecting: async (page) => {
    await watch(page, [granted()]);
    await watchingNow(page);
    await fake(page).emit({ type: 'reconnecting' });
    await expect(page.locator('#overlay')).toBeVisible();
  },
  ended: async (page) => {
    await watch(page, [granted()]);
    await watchingNow(page);
    await fake(page).emit({ type: 'ended' });
    await expect(page.locator('#card')).toBeVisible();
  },
  'sound-blocked': async (page) => {
    await fakeLiveKit(page, { still: true, soundBlocked: true });
    await answerTokens(page, [granted()]);
    await page.goto(`/watch#${CODE}`);
    await page.locator('#name').fill('Ana');
    await page.locator('#watch').click();
    await expect(page.locator('#sound')).toBeVisible();
  },
};

/** Waits for the scene and its font, then compares the page with its baseline. */
async function shoot(page: Page, scene: string, name: string) {
  await SCENES[scene]?.(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page
    .locator('#card-title, #stage-title')
    .first()
    .evaluate((element) => element.blur());
  // Through the DOM: the page's policy refuses the stylesheet Playwright's `style` would add.
  await page.locator('video').evaluate((video) => {
    video.style.visibility = 'hidden';
  });
  await expect(page).toHaveScreenshot(`${name}.png`);
}

const PAIRS = [
  { language: 'en', locale: 'en-US', scheme: 'dark', scenes: Object.keys(SCENES) },
  { language: 'pt-BR', locale: 'pt-BR', scheme: 'light', scenes: Object.keys(SCENES) },
  { language: 'en', locale: 'en-US', scheme: 'light', scenes: ['name', 'watching'] },
  { language: 'pt-BR', locale: 'pt-BR', scheme: 'dark', scenes: ['name', 'watching'] },
] as const;

for (const { language, locale, scheme, scenes } of PAIRS) {
  test.describe(`${language}, ${scheme}`, () => {
    test.use({ locale, colorScheme: scheme });
    for (const scene of scenes) {
      test(scene, ({ page }) => shoot(page, scene, `watch-${scene}-${language}-${scheme}`));
    }
  });
}

for (const [orientation, viewport] of [
  ['portrait', { width: 390, height: 844 }],
  ['landscape', { width: 844, height: 390 }],
] as const) {
  test.describe(`a phone in ${orientation}`, () => {
    test.use({ locale: 'en-US', colorScheme: 'dark', viewport, deviceScaleFactor: 1 });
    for (const scene of ['name', 'watching']) {
      test(scene, ({ page }) => shoot(page, scene, `watch-${scene}-phone-${orientation}`));
    }
  });
}
