// The watch page against a real LiveKit: the real LiveKit chunk, under the server's real
// Content Security Policy, joins a room with a subscribe-only token while a publisher shares
// a moving picture with sound, and plays it. The token endpoint is the test's, since the
// server's own endpoint and watch rooms are another change's; this checks everything after.

import { expect, type Page, test } from '@playwright/test';

import { deleteRoom, frame, guestToken, livekit, publish, roomName } from './livekit';
import { answerTokens, CODE, expectWellBehaved, granted, SHOW, watchRequests } from './support';

/** Counts the sounds the page plays through its audio context. */
async function countSounds(page: Page) {
  await page.addInitScript(() => {
    const sounds: string[] = [];
    Object.assign(window, { sounds });
    const original = AudioContext.prototype.createMediaStreamSource;
    AudioContext.prototype.createMediaStreamSource = function (stream) {
      sounds.push(stream.id);
      return original.call(this, stream);
    };
  });
}

async function watchRoom(page: Page, room: string, livekitUrl?: string) {
  await countSounds(page);
  const requests = await watchRequests(page);
  const sockets: string[] = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));
  await answerTokens(page, [granted({ token: guestToken(room), livekitUrl })]);
  await page.goto(`/watch#${CODE}`);
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Watch' }).click();
  return { requests, sockets };
}

async function expectMovingPicture(page: Page) {
  await expect(page.getByRole('status')).toHaveText(`Watching ${SHOW.nickname}’s screen.`, {
    timeout: 30_000,
  });
  await expect.poll(() => frame(page), { timeout: 30_000 }).not.toBe('');
  const first = await frame(page);
  await expect.poll(() => frame(page), { timeout: 30_000 }).not.toBe(first);
  await expect
    .poll(() => page.evaluate(() => (Reflect.get(window, 'sounds') as string[]).length))
    .toBeGreaterThan(0);
}

test('a guest watches a moving screen share through the server’s /rtc', async ({
  page,
  baseURL,
}) => {
  const room = roomName();
  const publisher = await publish(room);
  try {
    const { requests, sockets } = await watchRoom(page, room);
    await expectMovingPicture(page);
    const origin = new URL(baseURL ?? '');
    expect(sockets.length).toBeGreaterThan(0);
    for (const socket of sockets) {
      expect(socket.startsWith(`ws://${origin.host}/rtc`), socket).toBe(true);
    }
    await expectWellBehaved(page, requests, origin.origin);
  } finally {
    await publisher.browser.close();
  }
});

test('a guest watches through the LiveKit the server names, and sees the end', async ({ page }) => {
  const room = roomName();
  const publisher = await publish(room);
  try {
    const { sockets } = await watchRoom(page, room, livekit().url);
    await expectMovingPicture(page);
    expect(
      sockets.every((socket) => socket.startsWith(livekit().url)),
      sockets.join(),
    ).toBe(true);
    expect(await page.evaluate(() => Reflect.get(window, 'cspViolations'))).toEqual([]);
    await deleteRoom(room);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The stream has ended');
  } finally {
    await publisher.browser.close();
  }
});
