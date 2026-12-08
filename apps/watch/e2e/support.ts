// Helpers for the watch page's browser tests: the token endpoint answered by the test, the
// LiveKit chunk replaced by a double, and what the page must never do.

import { fileURLToPath } from 'node:url';

import { expect, type Page, type Request } from '@playwright/test';

/** A well-formed watch link code. */
export const CODE = 'mfrggzdfmztwq2lknnwg23tpob';

export const SHOW = { nickname: 'Bia', serverName: 'Os Amigos' };

const FAKE_STREAM = fileURLToPath(new URL('./fake-stream.js', import.meta.url));

/** How the LiveKit double behaves (e2e/fake-stream.js). */
export interface FakeSetup {
  readonly fail?: boolean;
  readonly still?: boolean;
  readonly picture?: boolean;
  readonly soundBlocked?: boolean;
  /** How many watch, as the room says once joined: 2 unless given. */
  readonly watching?: number;
}

/** An answer of the token endpoint: a status and its JSON body. */
export interface TokenAnswer {
  readonly status: number;
  readonly body: unknown;
}

export const granted = (overrides: Record<string, unknown> = {}): TokenAnswer => ({
  status: 200,
  body: {
    token: 'a-livekit-token',
    expiresAt: 4_102_444_800,
    identity: 'guest-0f3c',
    nickname: SHOW.nickname,
    serverName: SHOW.serverName,
    ...overrides,
  },
});

export const refused = (status: number, error: string): TokenAnswer => ({
  status,
  body: { error, message: `answered ${status} by the test` },
});

/** Serves the LiveKit double in place of the page's LiveKit chunk. */
export async function fakeLiveKit(page: Page, setup: FakeSetup = {}): Promise<void> {
  await page.addInitScript((value) => Object.assign(window, { watchFakeSetup: value }), setup);
  await page.route(/\/watch\/assets\/livekit-stream\.[^/]+\.js$/, (route) =>
    route.fulfill({ path: FAKE_STREAM, contentType: 'text/javascript; charset=utf-8' }),
  );
}

/** An answer the token endpoint holds back until the test releases it. */
export const HOLD = 'hold';

/**
 * Answers the token endpoint with `answers` in turn, the last one again once they run out
 * (a grant when there are none), and returns the bodies it was sent. `HOLD` is answered
 * with a grant once the test calls `release`.
 */
export async function answerTokens(page: Page, answers: readonly (TokenAnswer | typeof HOLD)[]) {
  const bodies: unknown[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/watch-tokens', async (route) => {
    bodies.push(route.request().postDataJSON());
    const answer = answers[Math.min(bodies.length, answers.length) - 1] ?? granted();
    if (answer === HOLD) {
      await held;
    }
    const { status, body } = answer === HOLD ? granted() : answer;
    await route.fulfill({ status, json: body });
  });
  return { bodies, release: () => release() };
}

/** Records every request the page makes, and every Content Security Policy violation. */
export async function watchRequests(page: Page) {
  const requests: Request[] = [];
  page.on('request', (request) => requests.push(request));
  await page.addInitScript(() => {
    const violations: string[] = [];
    Object.assign(window, { cspViolations: violations });
    document.addEventListener('securitypolicyviolation', (event) =>
      violations.push(`${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return requests;
}

/** Checks what the page must never do: put the code in a URL, go elsewhere, break its policy. */
export async function expectWellBehaved(page: Page, requests: readonly Request[], origin: string) {
  for (const request of requests) {
    expect(request.url(), 'the code is sent only in a request body').not.toContain(CODE);
    expect(new URL(request.url()).origin, 'every request stays on the page’s origin').toBe(origin);
  }
  expect(await page.evaluate(() => Reflect.get(window, 'cspViolations'))).toEqual([]);
}

/** Checks that the page stored nothing on the device. */
export async function expectNothingStored(page: Page) {
  expect(await page.context().cookies()).toEqual([]);
  const stored = await page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    databases: 'databases' in indexedDB ? (await indexedDB.databases()).length : 0,
  }));
  expect(stored).toEqual({ local: 0, session: 0, databases: 0 });
}

/** What the double reports (e2e/fake-stream.js). */
export function fake(page: Page) {
  return {
    volume: () => page.evaluate(() => Reflect.get(window, 'watchFake').volume as number),
    connections: () => page.evaluate(() => Reflect.get(window, 'watchFake').connections as number),
    soundStarted: () =>
      page.evaluate(() => Reflect.get(window, 'watchFake').soundStarted as boolean),
    emit: (event: { type: string; present?: boolean; blocked?: boolean; count?: number }) =>
      page.evaluate((value) => Reflect.get(window, 'watchFake').emit(value), event),
  };
}

/** Whether the stage's video is playing frames. */
export function videoPlaying(page: Page) {
  return page.evaluate(() => {
    const video = document.querySelector('video');
    return video !== null && video.videoWidth > 0 && !video.paused;
  });
}
