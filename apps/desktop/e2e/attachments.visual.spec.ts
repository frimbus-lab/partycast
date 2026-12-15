// Visual scenarios of attachments (ADR 0025) in PartyCast Classic and Light: a message
// with an image and one with a file in #clips, and the composer's strip of files about
// to be sent, one of them too large. Rendering is fixed as in visual.spec.ts.

import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { type CommunityServer, startCommunityServer } from './community-server';
import { answerDialogs, picturePath, removeProfile, temporaryProfile, withApp } from './support';
import {
  applyScenario,
  RENDERING,
  requireEmojiFont,
  SEED,
  screenshotter,
  type VisualScenario,
} from './visual-support';

test.skip(process.platform !== 'linux', 'baselines are rendered on Linux');

process.env.TZ = 'UTC';

/** The first button of the native join question. */
const JOIN = 0;

let server: CommunityServer;
let profile: string;

test.beforeAll(requireEmojiFont);

test.beforeEach(async () => {
  server = await startCommunityServer({ seed: SEED, attachments: true });
  profile = await temporaryProfile();
});

test.afterEach(async () => {
  await server.close();
  await removeProfile(profile);
});

/** Pictures and file cards differ by theme only, so both themes in one language. */
const THEMES: readonly VisualScenario[] = [
  { theme: 'classic', locale: 'en' },
  { theme: 'light', locale: 'en' },
];

for (const scenario of THEMES) {
  test(`attachments (${scenario.theme})`, async () => {
    await withApp(
      profile,
      async (page, app) => {
        await applyScenario(page, scenario);
        await page.getByRole('button', { name: 'Continue' }).click();
        await page.getByLabel('Invitation link').fill(server.link());
        await page.getByRole('button', { name: 'Continue' }).click();
        await answerDialogs(app, JOIN);
        await page.getByLabel('Your nickname').fill('Ana');
        await page.getByRole('button', { name: 'Join server' }).click();
        await page.getByRole('button', { name: /^clips/ }).click();
        const shot = screenshotter(page, scenario);
        await expect(page.getByRole('img', { name: 'Image: highlight.png' })).toBeVisible();
        await expect(page.getByText('game-night-rules.pdf')).toBeVisible();
        await shot('attachments-messages');
        const buffer = await readFile(picturePath('alpha.png'));
        await page.getByTestId('attach-input').setInputFiles([
          { name: 'alpha.png', mimeType: 'image/png', buffer },
          { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('bring snacks') },
          { name: 'replay.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2 * 1024 * 1024) },
        ]);
        const strip = page.getByRole('list', { name: 'Files to send' });
        await expect(strip.getByText('Ready to send')).toHaveCount(2);
        await expect(strip.getByText(/Larger than this server accepts/)).toBeVisible();
        await shot('attachments-pending');
      },
      RENDERING,
    );
  });
}
