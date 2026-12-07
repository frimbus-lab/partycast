// From opening a watch link to watching, with the keyboard, in every browser.

import { expect, test } from '@playwright/test';

import {
  answerTokens,
  CODE,
  expectNothingStored,
  expectWellBehaved,
  fake,
  fakeLiveKit,
  granted,
  SHOW,
  videoPlaying,
  watchRequests,
} from './support';

test('a guest goes from the link to watching with the keyboard alone', async ({
  page,
  baseURL,
  browserName,
}) => {
  const requests = await watchRequests(page);
  await fakeLiveKit(page);
  const tokens = await answerTokens(page, [granted()]);
  await page.goto(`/watch#${CODE}`);

  await expect(page.getByRole('heading', { name: 'Watch a stream' })).toBeVisible();
  const name = page.getByLabel('Your name');
  await expect(name).toBeFocused();
  await page.keyboard.type('  Ana ');
  await page.keyboard.press('Enter');

  await expect(page.getByRole('status')).toHaveText(`Watching ${SHOW.nickname}’s screen.`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `${SHOW.nickname}’s screen on ${SHOW.serverName}`,
  );
  expect(tokens.bodies).toEqual([{ code: CODE, name: 'Ana' }]);
  if (browserName !== 'webkit') {
    // WebKit on Linux plays no canvas stream; the real-LiveKit test covers playback.
    await expect.poll(() => videoPlaying(page)).toBe(true);
  }

  // Volume and mute, one control for every sound.
  const mute = page.getByRole('button', { name: 'Mute' });
  await mute.focus();
  await page.keyboard.press('Space');
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => fake(page).volume()).toBe(0);
  await page.keyboard.press('Space');
  await expect.poll(() => fake(page).volume()).toBe(1);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('slider', { name: 'Volume' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => fake(page).volume()).toBeCloseTo(0.95);

  await expectWellBehaved(page, requests, baseURL ?? '');
  await expectNothingStored(page);
});

test('the page asks for no camera, microphone or screen', async ({ page }) => {
  await page.addInitScript(() => {
    const asked: string[] = [];
    Object.assign(window, { asked });
    const devices = navigator.mediaDevices;
    if (devices) {
      devices.getUserMedia = async () => {
        asked.push('getUserMedia');
        throw new Error('not allowed');
      };
      devices.getDisplayMedia = async () => {
        asked.push('getDisplayMedia');
        throw new Error('not allowed');
      };
    }
  });
  await fakeLiveKit(page);
  await answerTokens(page, [granted()]);
  await page.goto(`/watch#${CODE}`);
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Watch' }).click();
  await expect(page.getByRole('status')).toHaveText(/^Watching/);
  expect(await page.evaluate(() => Reflect.get(window, 'asked'))).toEqual([]);
});

test('the page is served with its policy and links to its licenses', async ({ page }) => {
  const response = await page.goto(`/watch#${CODE}`);
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toContain("default-src 'none'");
  expect(headers['permissions-policy']).toContain('microphone=()');
  expect(headers['referrer-policy']).toBe('no-referrer');
  const licenses = page.getByRole('link', { name: 'Third-party licenses' });
  const notices = await page.request.get((await licenses.getAttribute('href')) ?? '');
  expect(notices.headers()['content-type']).toBe('text/plain; charset=utf-8');
  expect(await notices.text()).toContain('livekit-client');
});

test('full screen shows the stage, where the browser offers it', async ({ page }) => {
  await fakeLiveKit(page);
  await answerTokens(page, [granted()]);
  await page.goto(`/watch#${CODE}`);
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Watch' }).click();
  const button = page.getByRole('button', { name: 'Full screen' });
  test.skip(!(await button.isVisible()), 'this browser offers no full screen here');
  await button.click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('stage');
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
});
