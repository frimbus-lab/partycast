// Reaching a server by its address and joining it with the password or a request
// (joining.md §4): nothing but discovery is sent before the person trusts the server, and
// a pinned origin keeps its pin.

import { describe, expect, it } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { serviceFor } from '../test-support/service';

const ORIGIN = 'https://amigos.example.com';

async function setUp(configure: (server: FakeServer) => void = () => undefined) {
  const server = new FakeServer(ORIGIN);
  configure(server);
  return serviceFor(server);
}

describe('ServerService.reach', () => {
  it('asks before trusting an unpinned server, sending nothing but discovery', async () => {
    const { server, service, confirm } = await setUp((s) => {
      s.password = 'correct horse';
    });
    const reached = await service.reach('amigos.example.com', '');
    expect(reached).toEqual({
      ok: true,
      value: {
        origin: ORIGIN,
        fingerprint: server.fingerprint,
        name: server.name,
        access: ['invite', 'password'],
        joined: false,
      },
    });
    expect(confirm.asked).toEqual([
      {
        name: server.name,
        origin: ORIGIN,
        fingerprint: server.fingerprint,
        given: false,
        repin: false,
      },
    ]);
    expect([server.received.challenge, server.received.session]).toEqual([[], []]);
  });

  it('says the fingerprint was the one given, and refuses one the server does not have', async () => {
    const { server, service, confirm } = await setUp();
    await service.reach(ORIGIN, server.fingerprint);
    expect(confirm.asked).toMatchObject([{ given: true }]);
    const other = new FakeServer(ORIGIN).fingerprint;
    expect(await service.reach(ORIGIN, other)).toEqual({
      ok: false,
      reason: 'fingerprint_mismatch',
    });
    expect(confirm.asked).toHaveLength(1);
  });

  it('stops when the person does not trust the server, and then cannot join', async () => {
    const { server, service, confirm } = await setUp((s) => {
      s.requests = true;
    });
    confirm.answer = false;
    expect(await service.reach(ORIGIN, '')).toEqual({ ok: false, reason: 'cancelled' });
    expect(await service.joinByAddress(ORIGIN, 'Ana', null)).toEqual({
      ok: false,
      reason: 'invalid_request',
    });
    expect(server.received.session).toEqual([]);
  });

  it('refuses a typed address or fingerprint that is not one, before any request', async () => {
    const { server, service } = await setUp();
    expect(await service.reach('http://amigos.example.com', '')).toEqual({
      ok: false,
      reason: 'invalid_address',
    });
    expect(await service.reach(ORIGIN, 'pc1-nope')).toEqual({
      ok: false,
      reason: 'invalid_fingerprint',
    });
    expect(server.received.discovery).toEqual([]);
  });

  it('keeps the pin of a joined server: it opens, and another key is a conflict', async () => {
    const { server, service, link, confirm, reinstall } = await setUp();
    await service.join(link, 'Ana');
    const asked = confirm.asked.length;
    expect(await service.reach(ORIGIN, '')).toMatchObject({ ok: true, value: { joined: true } });
    expect(await service.reach(ORIGIN, new FakeServer(ORIGIN).fingerprint)).toEqual({
      ok: false,
      reason: 'pin_conflict',
    });
    reinstall(new FakeServer(ORIGIN));
    expect(await service.reach(ORIGIN, '')).toEqual({ ok: false, reason: 'pin_conflict' });
    expect(await service.reach(ORIGIN, server.fingerprint)).toEqual({
      ok: false,
      reason: 'pin_conflict',
    });
    expect(confirm.asked).toHaveLength(asked);
  });
});

describe('ServerService.joinByAddress', () => {
  it('joins with the password, saves the server and tells the linked devices', async () => {
    const { server, service, registry, joined } = await setUp((s) => {
      s.password = 'correct horse';
    });
    await service.reach(ORIGIN, '');
    const session = await service.joinByAddress(ORIGIN, 'Ana', 'correct horse');
    expect(session).toMatchObject({ ok: true, value: { member: { nickname: 'Ana' } } });
    expect(server.received.session).toMatchObject([
      { join: { password: 'correct horse', nickname: 'Ana' } },
    ]);
    expect(registry.get(ORIGIN)?.fingerprint).toBe(server.fingerprint);
    expect(joined).toHaveBeenCalledWith(ORIGIN);
  });

  it('passes on a wrong password, and joins with a request without one', async () => {
    const { server, service } = await setUp((s) => {
      s.password = 'correct horse';
      s.requests = true;
    });
    await service.reach(ORIGIN, '');
    expect(await service.joinByAddress(ORIGIN, 'Ana', 'wrong horse')).toEqual({
      ok: false,
      reason: 'password_incorrect',
    });
    expect(await service.joinByAddress(ORIGIN, 'Ana', null)).toMatchObject({ ok: true });
    expect(server.received.session.at(-1)).toMatchObject({ join: { nickname: 'Ana' } });
    expect(server.received.session.at(-1)).not.toHaveProperty('join.password');
  });
});
