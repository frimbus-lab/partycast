// Visual scenarios of the connection: the banner over the messages while the test
// community is down behind its proxy, and the network panel once it is back, in both
// themes and both locales. Whatever the clock decides (the countdown, how long the
// connection has lasted, round-trip times and their line) is masked.

import { expect, type Page, test } from '@playwright/test';

import { type CommunityServer, startCommunityServer } from './community-server';
import { banner, holdAutomaticAttempts } from './connection-support';
import { removeProfile, temporaryProfile, withApp } from './support';
import {
  applyScenario,
  RENDERING,
  requireEmojiFont,
  SEED,
  scenarios,
  screenshotter,
} from './visual-support';

test.skip(process.platform !== 'linux', 'baselines are rendered on Linux');

process.env.TZ = 'UTC';

let server: CommunityServer;
let profile: string;

test.beforeAll(requireEmojiFont);

test.beforeEach(async () => {
  server = await startCommunityServer({ seed: SEED });
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await server.close();
  await removeProfile(profile);
});

const status = (page: Page) => page.locator('.status [role="status"]');
const CONNECTED = { en: 'Connected', 'pt-BR': 'Conectado' } as const;

for (const scenario of scenarios) {
  const { theme, locale } = scenario;
  test(`the connection banner and the network panel (${theme}, ${locale})`, async () => {
    const link = server.link().replace(/^http:/, 'partycast:');
    await withApp(
      profile,
      async (page) => {
        await page.getByRole('button', { name: 'Join server' }).waitFor();
        await page.getByLabel('Your nickname').fill('Ana');
        await page.getByRole('button', { name: 'Join server' }).click();
        await expect(status(page)).toHaveText('Connected');
        await applyScenario(page, scenario);
        await expect(status(page)).toHaveText(CONNECTED[locale]);
        await expect(page.locator('.message')).toHaveCount(11);
        const shot = screenshotter(page, scenario);
        await page.clock.install();
        server.setDown(true);
        server.dropConnections();
        await expect(banner(page).locator('.connection-banner__retry')).toBeVisible({
          timeout: 10_000,
        });
        await shot('connection-banner', { mask: ['.connection-banner__retry'] });
        await holdAutomaticAttempts(page);
        server.setDown(false);
        await banner(page).getByRole('button').click();
        await page.clock.resume();
        await expect(banner(page)).toHaveCount(0, { timeout: 5_000 });
        await page.locator('.status__details').click();
        // The line exists once two round trips are measured. Attached, not visible: on a
        // steady connection every sample is equal, and a level line has an empty bounding
        // box, which Playwright counts as hidden even though its stroke is drawn.
        await expect(page.locator('.sparkline polyline')).toBeAttached({ timeout: 10_000 });
        await shot('network-panel', {
          mask: ['.network-panel__live', '.network-panel__state', '.sparkline'],
        });
      },
      [...RENDERING, link],
    );
  });
}
