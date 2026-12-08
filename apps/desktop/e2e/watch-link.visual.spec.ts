// Visual scenarios of watch links, in both themes and both locales: the invitation before
// anything is created, live with three watching and with nobody, ended, and failed; and the mark
// beside a member whose share browser guests watch, in the channel list and the voice
// view. The developer-only check (dev/WatchLinkCheck.tsx) renders them over a demo room,
// with no LiveKit and no server. The link's address is masked, as every origin is.

import { expect, type Page, test } from '@playwright/test';

import { removeProfile, temporaryProfile, withApp } from './support';
import { applyScenario, RENDERING, scenarios, screenshotter } from './visual-support';

test.skip(process.platform !== 'linux', 'baselines are rendered on Linux');

let profile: string;

test.beforeEach(async () => {
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await removeProfile(profile);
});

for (const scenario of scenarios) {
  test(`watch links (${scenario.theme}, ${scenario.locale})`, async () => {
    await withApp(
      profile,
      async (page) => {
        await applyScenario(page, scenario);
        const shot = screenshotter(page, scenario);
        await showCheck(page, 'indicator');
        await expect(page.locator('.voice-card__web')).toBeVisible();
        await shot('watch-link-indicator');
        for (const name of ['invite', 'live-guests', 'live-nobody', 'ended', 'error'] as const) {
          await showCheck(page, name);
          await shot(`watch-link-${name}`);
        }
      },
      RENDERING,
    );
  });
}

type CheckScenario = 'indicator' | 'invite' | 'live-guests' | 'live-nobody' | 'ended' | 'error';

/** What each scenario shows once it has settled. */
const SETTLED: Readonly<Record<CheckScenario, string>> = {
  indicator: '.voice-member__web .web-guests',
  invite: '.watch-link-dialog .watch-choices',
  'live-guests': '.watch-guests',
  'live-nobody': '.watch-link-dialog .created-link',
  ended: '.watch-link-dialog__note',
  error: '.watch-link-dialog .note--error',
};

async function showCheck(page: Page, scenario: CheckScenario): Promise<void> {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, `#/dev/watch-link/${scenario}`);
  await expect(page.locator(`.watch-link-check[data-scenario="${scenario}"]`)).toBeVisible();
  await expect(page.locator(SETTLED[scenario]).first()).toBeVisible();
  await expect(page.locator('.voice-card').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
