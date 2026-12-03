import { describe, expect, it } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { serviceFor } from '../test-support/service';

const ORIGIN = 'https://amigos.example.com';

async function joined() {
  const setup = await serviceFor(new FakeServer(ORIGIN));
  await setup.service.join(setup.link, 'Ana');
  return setup;
}

describe('ServerService.leave', () => {
  it('asks, tells the server with a fresh session, then forgets the server', async () => {
    const { server, allowlist, confirm, service } = await joined();
    expect(await service.leave(ORIGIN)).toEqual({ ok: true, value: null });
    expect(confirm.asked.at(-1)).toEqual({
      server: expect.objectContaining({ origin: ORIGIN, fingerprint: server.fingerprint }),
    });
    expect(server.received.leave).toHaveLength(1);
    expect(typeof server.received.leave[0]).toBe('string');
    expect(service.list()).toEqual([]);
    expect(allowlist.allows(`${ORIGIN}/api/v1/me`)).toBe(false);
  });

  it('tells the linked devices of a server left, and of a server joined once only', async () => {
    const setup = await joined();
    expect(setup.joined.mock.calls).toEqual([[ORIGIN]]);
    await setup.service.join(setup.link, 'Ana');
    expect(setup.joined).toHaveBeenCalledTimes(1);
    expect(setup.left).not.toHaveBeenCalled();
    await setup.service.leave(ORIGIN);
    expect(setup.left).toHaveBeenCalledWith(expect.objectContaining({ origin: ORIGIN }));
  });

  it('does nothing when the person cancels', async () => {
    const { server, confirm, service } = await joined();
    confirm.answer = false;
    expect(await service.leave(ORIGIN)).toEqual({ ok: false, reason: 'cancelled' });
    expect(server.received.leave).toEqual([]);
    expect(service.list()).toHaveLength(1);
  });

  it('forgets a server that already removed or banned this key', async () => {
    const { server, service } = await joined();
    server.devices.clear();
    expect(await service.leave(ORIGIN)).toEqual({ ok: true, value: null });
    expect(server.received.leave).toEqual([]);
    expect(service.list()).toEqual([]);
  });

  it('keeps the server when it refuses, such as for its last owner', async () => {
    const { server, service } = await joined();
    server.answers.leave = async () => ({
      status: 403,
      body: { error: 'forbidden', message: 'the last owner cannot leave' },
    });
    expect(await service.leave(ORIGIN)).toEqual({ ok: false, reason: 'forbidden' });
    expect(service.list()).toHaveLength(1);
  });

  it('keeps the server when it cannot be reached', async () => {
    const { server, service } = await joined();
    server.answers.leave = () => Promise.reject(new Error('offline'));
    expect(await service.leave(ORIGIN)).toEqual({ ok: false, reason: 'unreachable' });
    expect(service.list()).toHaveLength(1);
  });

  it('refuses a server this device has not joined', async () => {
    const { service } = await serviceFor(new FakeServer(ORIGIN));
    expect(await service.leave(ORIGIN)).toEqual({ ok: false, reason: 'not_joined' });
  });
});
