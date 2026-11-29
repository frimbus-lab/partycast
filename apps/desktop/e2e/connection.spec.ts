// A server behind a reverse proxy goes down: the proxy answers every request, the
// WebSocket upgrade included, with a 502 page, as Cloudflare does. The app tells that
// apart from an unreachable server, says so calmly once the grace period has passed,
// never interrupts, and comes back when the server does.

import { expect, test } from '@playwright/test';

import { type CommunityServer, startCommunityServer } from './community-server';
import {
  banner,
  bannersSeen,
  holdAutomaticAttempts,
  interruptions,
  recordBanners,
  recordInterruptions,
} from './connection-support';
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

test('a server down behind its proxy reads as down, quietly, and comes back', async () => {
  const link = server.link().replace(/^http:/, 'partycast:');
  await withApp(
    profile,
    async (page, app) => {
      await page.getByLabel('Your nickname').fill('Ana');
      await page.getByRole('button', { name: 'Join server' }).click();
      await expect(page.getByRole('status').first()).toHaveText('Connected');
      await page.clock.install();
      await recordBanners(page);
      await recordInterruptions(app);
      server.setDown(true);
      server.dropConnections();
      await expect(banner(page)).toContainText('Os Amigos is down for the moment.', {
        timeout: 10_000,
      });
      await expect(page.getByRole('status').first()).toHaveText('Connection lost. Reconnecting…');
      const composer = page.getByRole('textbox', { name: 'Message #general' });
      await composer.fill('see you soon');
      await composer.press('Enter');
      await expect(page.locator('.message__status--queued')).toHaveText(
        'Waiting for the connection',
      );
      await holdAutomaticAttempts(page);
      server.setDown(false);
      await banner(page).getByRole('button', { name: 'Retry now' }).click();
      await expect(banner(page)).toHaveText('Reconnected');
      await page.clock.resume();
      await expect(banner(page)).toHaveCount(0, { timeout: 5_000 });
      await expect(page.getByRole('status').first()).toHaveText('Connected');
      // What came before "down" was quiet: never "Can't reach", never an alert.
      expect((await bannersSeen(page)).filter((text) => text.includes('reach'))).toEqual([]);
      expect(await interruptions(app)).toEqual([]);
    },
    [link],
  );
});
