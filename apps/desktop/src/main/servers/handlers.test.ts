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
  return { ...harness, inbox, handlers: serverHandlers(harness.service, inbox) };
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
    expect(await handlers.forget(value)).toEqual(INVALID);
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
