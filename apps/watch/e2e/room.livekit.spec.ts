// The watch page against a real LiveKit: the real LiveKit chunk, under the server's real
// Content Security Policy, joins a room with a subscribe-only token while a publisher shares
// a moving picture with sound, and plays it. The token endpoint is the test's: a watch room
// needs a member publishing from the desktop app, which the client's change tests end to
// end; this checks everything after the token. The server names no LiveKit URL of its own
// here, so the page reaches LiveKit through the server's /rtc, as its policy allows.

import { expect, type Page, test } from '@playwright/test';

import { deleteRoom, frame, guestToken, publish, roomName, setMetadata } from './livekit';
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

/** Opens the link in `page` and watches `room` as a guest. */
async function watchRoom(page: Page, room: string) {
  await countSounds(page);
  const requests = await watchRequests(page);
  const sockets: string[] = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));
  await answerTokens(page, [granted({ token: guestToken(room) })]);
  await page.goto(`/watch#${CODE}`);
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

test('guests read how many watch from the room, and see the stream end', async ({ page }) => {
  const room = roomName();
  const publisher = await publish(room);
  const other = await page.context().newPage();
  const viewers = (guest: Page) => guest.locator('#viewers-text');
  try {
    // Written before anyone joins, as the server does when it opens the room.
    await setMetadata(room, '{"v":1,"watching":0}');
    await watchRoom(page, room);
    await expectMovingPicture(page);
    // Read when the page joins: the guest counts, even before the server has.
    await expect(viewers(page)).toHaveText('1 watching');
    await watchRoom(other, room);
    await expectMovingPicture(other);
    // Read as it changes, by every guest.
    await setMetadata(room, '{"v":1,"watching":2}');
    await expect(viewers(page)).toHaveText('2 watching');
    await expect(viewers(other)).toHaveText('2 watching');
    expect(await page.evaluate(() => Reflect.get(window, 'cspViolations'))).toEqual([]);
    await deleteRoom(room);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The stream has ended');
    await expect(other.getByRole('heading', { level: 1 })).toHaveText('The stream has ended');
  } finally {
    await publisher.browser.close();
  }
});
