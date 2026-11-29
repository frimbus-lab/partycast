// Visual scenarios of built-in themes beyond the two every suite renders (PartyCast
// Classic and Light): the joined community's conversation in PartyCast Dark, a dark and a
// light adapted scheme, high contrast, and compact density with a custom accent. Rendering is fixed as in visual.spec.ts.

import { expect, type Page, test } from '@playwright/test';

import { DEFAULT_APPEARANCE } from '../src/shared/settings';
import { type CommunityServer, startCommunityServer } from './community-server';
import { answerDialogs, removeProfile, temporaryProfile, withApp } from './support';
import { RENDERING, requireEmojiFont, SEED, screenshotter } from './visual-support';

test.skip(process.platform !== 'linux', 'baselines are rendered on Linux');

process.env.TZ = 'UTC';

const JOIN = 0;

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

const looks = [
  { name: 'partycast-dark', appearance: { theme: 'partycast-dark' } },
  { name: 'catppuccin-mocha', appearance: { theme: 'catppuccin-mocha' } },
  { name: 'solarized-light', appearance: { theme: 'solarized-light' } },
  { name: 'high-contrast', appearance: { theme: 'high-contrast' } },
  {
    name: 'tokyo-night-day-compact',
    appearance: { theme: 'tokyo-night-day', density: 'compact', accent: '#c2185b' },
  },
] as const;

async function look(page: Page, appearance: object): Promise<void> {
  await page.evaluate((value) => window.partycast.settings.change({ appearance: value }), {
    ...DEFAULT_APPEARANCE,
    ...appearance,
  });
}

test('the conversation in other built-in themes', async () => {
  await withApp(
    profile,
    async (page, app) => {
      await page.evaluate(() => window.partycast.settings.change({ locale: 'en' }));
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.getByLabel('Invitation link').fill(server.link());
      await page.getByRole('button', { name: 'Continue' }).click();
      await answerDialogs(app, JOIN);
      await page.getByLabel('Your nickname').fill('Ana');
      await page.getByRole('button', { name: 'Join server' }).click();
      await expect(page.locator('.message')).toHaveCount(11);
      for (const { name, appearance } of looks) {
        await look(page, appearance);
        await expect
          .poll(() =>
            page.evaluate(() => document.documentElement.style.getPropertyValue('--color-night')),
          )
          .not.toBe('#0a0710');
        await screenshotter(page)(`theme-${name}`);
      }
    },
    RENDERING,
  );
});
