// Joins a real partycast-server through `window.partycast`, then uses the session from the
// renderer the way the app will. `mise run test:desktop-server` starts the release server
// on a free loopback port and passes an owner invitation in PARTYCAST_E2E_INVITATION.
// Session tokens stay inside the renderer: no test returns or prints one.

import { expect, type Page, test } from '@playwright/test';

import { type RedirectingServer, startRedirectingServer } from './redirecting-server';
import {
  answerDialogs,
  askedDialogs,
  probe,
  probeSocket,
  removeProfile,
  temporaryProfile,
  withApp,
} from './support';

const invitation = process.env.PARTYCAST_E2E_INVITATION ?? '';
const origin = invitation.split('/i/')[0] ?? '';
/** The same server on another origin: reachable, but never joined. */
const otherOrigin = origin.replace('//localhost:', '//127.0.0.1:');
const appLink = invitation.replace(/^http:/, 'partycast:');
const JOIN = 0;
const CANCEL = 1;

test.describe.configure({ mode: 'serial' });

let device: string;
let redirecting: RedirectingServer;

test.beforeAll(async () => {
  expect(invitation, 'run `mise run test:desktop-server`, which starts a server').toMatch(
    /^http:\/\/localhost:\d+\/i\//,
  );
  device = await temporaryProfile();
  redirecting = await startRedirectingServer();
});

test.afterAll(async () => {
  await removeProfile(device);
  await redirecting.close();
});

/** Joins `link` (or signs in) and calls `GET /api/v1/me` on `target` with the session. */
function useSession(page: Page, link: string | null, target = origin) {
  return page.evaluate(
    async ({ link, origin, target }) => {
      const result =
        link === null
          ? await window.partycast.servers.signIn(origin)
          : await window.partycast.servers.join(link, 'Ana');
      if (!result.ok) {
        return { failure: result.reason };
      }
      const headers = { authorization: `Bearer ${result.value.token}` };
      const me = await fetch(`${target}/api/v1/me`, { headers }).then(
        async (response) => ({ status: response.status, member: await response.json() }),
        () => 'blocked',
      );
      return { member: result.value.member, server: result.value.server, me };
    },
    { link, origin, target },
  );
}

/** Opens the realtime WebSocket with a fresh session and returns the first frame's type. */
function realtimeHello(page: Page) {
  return page.evaluate(async (origin) => {
    const result = await window.partycast.servers.signIn(origin);
    if (!result.ok) {
      return result.reason;
    }
    const socket = new WebSocket(`${origin.replace(/^http/, 'ws')}/api/v1/realtime`);
    return new Promise<string>((resolve) => {
      socket.onopen = () =>
        socket.send(JSON.stringify({ type: 'hello', token: result.value.token }));
      socket.onmessage = (event) => {
        resolve(JSON.parse(String(event.data)).type);
        socket.close();
      };
      socket.onerror = () => resolve('blocked');
    });
  }, origin);
}

const servers = (page: Page) => page.evaluate(() => window.partycast.servers.list());
const forget = (page: Page) =>
  page.evaluate((origin) => window.partycast.servers.forget(origin), origin);

test('joins an invitation the operating system opened, without a prompt', async () => {
  await withApp(
    device,
    async (page, app) => {
      await answerDialogs(app, CANCEL);
      // The app took the link at start and shows its join screen; it is taken only once.
      await expect(page.getByRole('heading', { name: 'Desktop end-to-end test' })).toBeVisible();
      expect(await page.evaluate(() => window.partycast.servers.takeInvitation())).toBeNull();
      const link = invitation;
      const preview = await page.evaluate(
        (link) => window.partycast.servers.inspect(link),
        appLink,
      );
      expect(preview).toMatchObject({
        ok: true,
        value: { origin, joined: false, pinnedFingerprint: null },
      });
      expect(await useSession(page, link)).toMatchObject({
        member: { nickname: 'Ana', role: 'owner' },
        server: { origin },
        me: { status: 200, member: { nickname: 'Ana', role: 'owner' } },
      });
      expect(await realtimeHello(page)).toBe('ready');
      expect(await askedDialogs(app)).toEqual([]);
    },
    [appLink],
  );
});

test('reaches joined servers only: the allowlist and the CSP block the rest', async () => {
  await withApp(device, async (page) => {
    // Loopback http passes the CSP; the network allowlist cancels it.
    expect(await useSession(page, null, otherOrigin)).toMatchObject({ me: 'blocked' });
    expect(await probe(page, `${otherOrigin}/healthz`)).toEqual({ outcome: 'blocked' });
    expect(await probeSocket(page, `${otherOrigin.replace(/^http/, 'ws')}/api/v1/realtime`)).toBe(
      'blocked',
    );
    // Plain http to any other host never leaves the renderer.
    expect(await probe(page, 'http://example.com/')).toEqual({
      outcome: 'blocked',
      violated: 'connect-src',
    });
    expect(await probe(page, `${origin}/healthz`)).toEqual({ outcome: 'reached' });
    expect(await probeSocket(page, `${origin.replace(/^http/, 'ws')}/api/v1/realtime`)).toBe(
      'opened',
    );
  });
});

test('keeps the server across restarts, its pin and when it was joined', async () => {
  await withApp(device, async (page, app) => {
    await answerDialogs(app, CANCEL);
    const [joined] = await servers(page);
    expect(joined).toMatchObject({ origin });
    expect(await useSession(page, null)).toMatchObject({
      me: { status: 200, member: { nickname: 'Ana' } },
    });
    // A member joining again just signs in: no prompt, and `addedAt` stays.
    expect(await useSession(page, appLink)).toMatchObject({ server: { addedAt: joined?.addedAt } });
    const fingerprint = invitation.split('#')[1];
    const takeover = invitation.replace(/#.*/, `#pc1-${'a'.repeat(32)}`);
    expect(fingerprint).not.toBe(`pc1-${'a'.repeat(32)}`);
    expect(await useSession(page, takeover)).toEqual({ failure: 'pin_conflict' });
    expect(await servers(page)).toEqual([joined]);
    expect(await askedDialogs(app)).toEqual([]);
  });
});

test('forgets a server only once the user confirms, then joins it again', async () => {
  await withApp(device, async (page, app) => {
    await answerDialogs(app, CANCEL);
    expect(await forget(page)).toEqual({ ok: false, reason: 'cancelled' });
    expect(await servers(page)).toHaveLength(1);
    await answerDialogs(app, JOIN);
    expect(await forget(page)).toEqual({ ok: true, value: null });
    expect(await askedDialogs(app)).toEqual([expect.stringContaining(origin)]);
    expect(await servers(page)).toEqual([]);
    expect(await probe(page, `${origin}/healthz`)).toEqual({ outcome: 'blocked' });
    // A pasted link needs the user's yes; this device is still a member, so it signs in.
    expect(await useSession(page, appLink)).toMatchObject({ me: { status: 200 } });
    expect(await askedDialogs(app)).toHaveLength(2);
  });
});

test('asks before joining a link the renderer supplied; another device cannot reuse it', async () => {
  const other = await temporaryProfile();
  try {
    await withApp(other, async (page, app) => {
      await answerDialogs(app, CANCEL);
      expect(await useSession(page, appLink)).toEqual({ failure: 'cancelled' });
      const [question] = await askedDialogs(app);
      expect(question).toContain(origin);
      expect(question).toContain(invitation.split('#')[1]);
      await answerDialogs(app, JOIN);
      expect(await useSession(page, appLink)).toEqual({ failure: 'invitation_invalid' });
      expect(await servers(page)).toEqual([]);
      expect(await probe(page, `${origin}/healthz`)).toEqual({ outcome: 'blocked' });
    });
  } finally {
    await removeProfile(other);
  }
});

test('a joined origin cannot redirect the renderer to one it has not joined', async () => {
  const other = await temporaryProfile();
  try {
    await withApp(other, async (page, app) => {
      await answerDialogs(app, JOIN);
      const joined = await page.evaluate(
        (link) => window.partycast.servers.join(link, 'Ana'),
        redirecting.link,
      );
      expect(joined).toMatchObject({ ok: true });
      const redirect = (to: string) =>
        `${redirecting.origin}/redirect?to=${encodeURIComponent(to)}`;
      expect(await probe(page, redirect(`${redirecting.origin}/.well-known/partycast`))).toEqual({
        outcome: 'reached',
      });
      expect(await probe(page, redirect(`${otherOrigin}/healthz`))).toEqual({ outcome: 'blocked' });
    });
  } finally {
    await removeProfile(other);
  }
});
