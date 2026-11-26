// A resync against the test community: its realtime connections drop and the app comes
// back into a fresh stream. The reader keeps their place and their scroll mode, and the
// unread divider moves to the read position the snapshot now reports.

import { expect, type Page, test } from '@playwright/test';

import { type CommunityServer, startCommunityServer } from './community-server';
import { removeProfile, temporaryProfile, withApp } from './support';

let server: CommunityServer;
let profile: string;

test.beforeEach(async () => {
  server = await startCommunityServer();
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await server.close();
  await removeProfile(profile);
});

const list = (page: Page) => page.getByRole('region', { name: 'Messages in #game-night' });

/** The id of the first message whose top is inside the list's viewport. */
function firstVisible(page: Page): Promise<string | undefined> {
  return list(page).evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    const rows = [...element.querySelectorAll<HTMLElement>('[data-key^="message-"]')];
    return rows.find((row) => row.getBoundingClientRect().top >= top)?.dataset.key;
  });
}

function aroundRequests(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      performance
        .getEntriesByType('resource')
        .filter((entry) => /[?&]around=\d+/.test(entry.name) && !entry.name.includes('limit=1'))
        .length,
  );
}

test('keeps the reader’s place, scroll mode and a current divider across a resync', async () => {
  const link = server.link().replace(/^http:/, 'partycast:');
  await withApp(
    profile,
    async (page) => {
      await page.getByLabel('Your nickname').fill('Ana');
      await page.getByRole('button', { name: 'Join server' }).click();
      await page.getByRole('button', { name: /^game-night/ }).click();
      await expect(list(page).locator('[data-key="unread"]')).toBeInViewport();
      // Read a little way down: browsing, between the divider and the bottom. Set at once,
      // as a wheel scrolls smoothly on some systems and would still be moving.
      await list(page).evaluate((element) => {
        element.scrollTop += 300;
      });
      const jump = page.getByRole('button', { name: /^Jump to present/ });
      await expect(jump).toBeVisible();
      const place = await firstVisible(page);
      expect(place).toBeDefined();
      server.markRead(2, 70);
      server.dropConnections();
      await expect.poll(() => aroundRequests(page)).toBe(1);
      await expect(list(page).locator(`[data-key="${place}"]`)).toBeInViewport();
      await expect(jump).toBeVisible();
      const next = list(page).locator('[data-key="unread"] + li');
      await expect(next).toHaveAttribute('data-key', 'message-71');
    },
    [link],
  );
});
