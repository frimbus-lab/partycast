import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { serviceFor } from '../test-support/service';
import { serverHandlers } from './handlers';
import { InvitationInbox } from './invitation-inbox';

const ORIGIN = 'https://amigos.example.com';
const INVALID = { ok: false, reason: 'invalid_request' };

async function setUp() {
  const harness = await serviceFor(new FakeServer(ORIGIN));
  const inbox = new InvitationInbox(() => undefined);
  const clipboard = { writeText: vi.fn<(text: string) => void>() };
  return {
    ...harness,
    inbox,
    clipboard,
    handlers: serverHandlers(harness.service, inbox, clipboard),
  };
}

/** Anything the renderer could send that is not a string. */
const notText = fc.anything().filter((value) => typeof value !== 'string');

describe('serverHandlers: argument validation', () => {
  test.prop([notText])('refuses arguments that are not strings', async (value) => {
    const { handlers, link, server } = await setUp();
    expect(await handlers.inspect(value)).toEqual(INVALID);
    expect(await handlers.join(value, 'Ana')).toEqual(INVALID);
    expect(await handlers.join(link, value)).toEqual(INVALID);
    expect(await handlers.signIn(value)).toEqual(INVALID);
    expect(await handlers.probe(value)).toEqual(INVALID);
    expect(await handlers.forget(value)).toEqual(INVALID);
    expect(server.received.discovery).toEqual([]);
  });

  test.prop([notText.filter((value) => value !== null)])(
    'refuses a reach or a join by address with arguments that are not strings',
    async (value) => {
      const { handlers, server } = await setUp();
      expect(await handlers.reach(value, '')).toEqual(INVALID);
      expect(await handlers.reach('amigos.example.com', value)).toEqual(INVALID);
      expect(await handlers.joinByAddress(value, 'Ana', null)).toEqual(INVALID);
      expect(await handlers.joinByAddress(ORIGIN, value, null)).toEqual(INVALID);
      expect(await handlers.joinByAddress(ORIGIN, 'Ana', value)).toEqual(INVALID);
      expect(server.received.discovery).toEqual([]);
    },
  );

  it('refuses an oversized address, fingerprint or password unread', async () => {
    const { handlers, server } = await setUp();
    expect(await handlers.reach('a'.repeat(301), '')).toEqual(INVALID);
    expect(await handlers.reach(ORIGIN, 'a'.repeat(129))).toEqual(INVALID);
    expect(await handlers.joinByAddress(ORIGIN, 'Ana', 'a'.repeat(1025))).toEqual(INVALID);
    expect(server.received.discovery).toEqual([]);
  });

  it('refuses oversized strings unread', async () => {
    const { handlers, link } = await setUp();
    expect(await handlers.inspect(`${link}${'a'.repeat(2048)}`)).toEqual(INVALID);
    expect(await handlers.join(link, 'a'.repeat(257))).toEqual(INVALID);
  });

  it.each(['https://amigos.example.com/', 'http://amigos.example.com', 'amigos.example.com'])(
    'refuses %s as an origin',
    async (origin) => {
      const { handlers } = await setUp();
      expect(await handlers.signIn(origin)).toEqual(INVALID);
      expect(await handlers.forget(origin)).toEqual(INVALID);
    },
  );
});

describe('serverHandlers: calls', () => {
  it('passes valid calls to the service', async () => {
    const { handlers, link } = await setUp();
    expect(await handlers.inspect(link)).toMatchObject({ ok: true });
    expect(await handlers.join(link, 'Ana')).toMatchObject({ ok: true });
    expect(await handlers.signIn(ORIGIN)).toMatchObject({ ok: true });
    expect(await handlers.probe(ORIGIN)).toMatchObject({ ok: true });
    expect(handlers.list()).toMatchObject([{ origin: ORIGIN }]);
    expect(await handlers.forget(ORIGIN)).toEqual({ ok: true, value: null });
    expect(handlers.list()).toEqual([]);
  });

  it('takes the pending invitation', async () => {
    const { handlers, inbox, link } = await setUp();
    inbox.offer([link.replace('https://', 'partycast://')]);
    expect(handlers.takeInvitation()).toBe(link);
    expect(handlers.takeInvitation()).toBeNull();
  });

  it('turns an unexpected rejection into a result', async () => {
    const { handlers, service, link } = await setUp();
    vi.spyOn(service, 'join').mockRejectedValue(new Error('bug'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await handlers.join(link, 'Ana')).toEqual({ ok: false, reason: 'unexpected' });
  });
});

describe('serverHandlers: copying invitation links', () => {
  it('copies the pinned link of a joined server', async () => {
    const { handlers, clipboard, link } = await setUp();
    await handlers.join(link, 'Ana');
    const { fingerprint } = handlers.list()[0] ?? { fingerprint: '' };
    const created = `${ORIGIN}/i/AbC123#${fingerprint}`;
    expect(handlers.copyInvitationLink(ORIGIN, created)).toEqual({ ok: true, value: null });
    expect(clipboard.writeText).toHaveBeenCalledWith(created);
  });

  test.prop([fc.anything(), fc.anything()], { numRuns: 30 })(
    'copies nothing else, whatever the renderer sends',
    async (origin, text) => {
      const { handlers, clipboard, link } = await setUp();
      await handlers.join(link, 'Ana');
      fc.pre(!(typeof text === 'string' && text.startsWith(`${ORIGIN}/i/`)));
      expect(handlers.copyInvitationLink(origin, text)).toEqual(INVALID);
      expect(handlers.copyInvitationLink(ORIGIN, text)).toEqual(INVALID);
      expect(clipboard.writeText).not.toHaveBeenCalled();
    },
  );

  it('refuses a server this device has not joined, and another fingerprint', async () => {
    const { handlers, clipboard, link } = await setUp();
    const fingerprint = link.split('#')[1] ?? '';
    expect(handlers.copyInvitationLink(ORIGIN, `${ORIGIN}/i/abc#${fingerprint}`)).toEqual(INVALID);
    await handlers.join(link, 'Ana');
    const other = 'pc1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    expect(handlers.copyInvitationLink(ORIGIN, `${ORIGIN}/i/abc#${other}`)).toEqual(INVALID);
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });
});

describe('serverHandlers: copying watch links', () => {
  const WATCH = `${ORIGIN}/watch#thisisthewatchcodesecret27`;

  it('copies a watch link of a joined server', async () => {
    const { handlers, clipboard, link } = await setUp();
    await handlers.join(link, 'Ana');
    expect(handlers.copyWatchLink(ORIGIN, WATCH)).toEqual({ ok: true, value: null });
    expect(clipboard.writeText).toHaveBeenCalledWith(WATCH);
  });

  it('copies nothing for a server this device has not joined, or another shape', async () => {
    const { handlers, clipboard, link } = await setUp();
    expect(handlers.copyWatchLink(ORIGIN, WATCH)).toEqual(INVALID);
    await handlers.join(link, 'Ana');
    for (const text of [
      `${ORIGIN}/watch#THISISTHEWATCHCODESECRET27`,
      `${ORIGIN}/watch#short`,
      `${ORIGIN}/watch#thisisthewatchcodesecret27x`,
      `https://elsewhere.example.com/watch#thisisthewatchcodesecret27`,
      `${ORIGIN}/i/thisisthewatchcodesecret27`,
      42,
    ]) {
      expect(handlers.copyWatchLink(ORIGIN, text)).toEqual(INVALID);
    }
    expect(handlers.copyWatchLink(42, WATCH)).toEqual(INVALID);
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });
});
