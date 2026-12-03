import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { apiError } from '../test-support/fake-devices';
import { FakeServer } from '../test-support/fake-server';
import { guestDevice, hostDevice, ManualTimers } from '../test-support/linking';
import { compareDigits } from './comparison';
import { openHostSlot } from './host';
import { inviteEverywhere } from './invitations';
import { statusOfError } from './progress';
import { PairingEnded, RelayClient } from './relay';
import { openLinking } from './setup';

describe('statusOfError', () => {
  it.each([
    ['key_in_use', 'keyInUse'],
    ['unreachable', 'unreachable'],
    ['server_down', 'unreachable'],
    ['unsupported', 'unsupported'],
    ['feature_disabled', 'unsupported'],
    ['banned', 'failed'],
  ])('reads %s as %s', (error, status) => {
    expect(statusOfError(error)).toBe(status);
  });
});

describe('compareDigits', () => {
  it('reads a dialog that fails as a no', async () => {
    const relay = new RelayClient({
      connect: () => ({ send: () => undefined, close: () => undefined }),
      url: 'wss://a.example/api/v1/pairing/K7QM4XRT',
      hello: { type: 'guest' },
      timers: new ManualTimers(),
      lifetimeMs: 1000,
      signal: new AbortController().signal,
    });
    const confirm = vi.fn(() => Promise.reject(new Error('no window')));
    const question = { role: 'guest', digits: '000 000', relay: 'A' } as const;
    await expect(
      compareDigits({ confirm, relay, timers: new ManualTimers(), question }),
    ).rejects.toEqual(new PairingEnded('declined'));
  });
});

describe('openHostSlot', () => {
  it('passes over a signed-out server and one that will not open a slot', async () => {
    const servers: [FakeServer, FakeServer, FakeServer] = [
      new FakeServer('https://a.example'),
      new FakeServer('https://b.example'),
      new FakeServer('https://c.example'),
    ];
    const host = await hostDevice(servers);
    await host.registry.patch(servers[0].origin, { signedOut: true });
    servers[1].answers.devices = async () => apiError(429, 'rate_limited');
    const slot = await openHostSlot(host.ports);
    expect(slot?.entry.origin).toBe(servers[2].origin);
    expect(servers[0].received.session).toEqual([]);
  });

  it('opens none on an https server at a loopback address, which no link can name', async () => {
    const servers: [FakeServer] = [new FakeServer('https://127.0.0.1:8443')];
    const host = await hostDevice(servers);
    expect(await openHostSlot(host.ports)).toBeUndefined();
  });
});

describe('inviteEverywhere', () => {
  it('reports why a server refused, and asks nothing when no server lists devices', async () => {
    const servers: [FakeServer] = [new FakeServer('https://a.example')];
    const host = await hostDevice(servers);
    servers[0].answers.challenge = async () => apiError(403, 'banned');
    const entries = host.registry.list();
    expect(await inviteEverywhere(host, entries, 'Laptop')).toEqual([
      { entry: entries[0], status: 'failed', reason: 'banned' },
    ]);
    expect(host.asked).toEqual([]);
  });

  it('reports a server that refuses the invitation itself', async () => {
    const servers: [FakeServer] = [new FakeServer('https://a.example')];
    const host = await hostDevice(servers);
    const normal = servers[0].send.bind(servers[0]);
    servers[0].send = (request) =>
      request.url.endsWith('/device-invitations')
        ? Promise.resolve(apiError(429, 'rate_limited'))
        : normal(request);
    const [invited] = (await inviteEverywhere(host, host.registry.list(), null)) ?? [];
    expect(invited).toMatchObject({ status: 'failed', reason: 'rate_limited' });
  });
});

describe('openLinking', () => {
  it('wires the service to the bridge', async () => {
    const servers: [FakeServer] = [new FakeServer('https://a.example')];
    servers[0].pairingFeature = false;
    const host = await hostDevice(servers);
    const guest = await guestDevice(servers);
    const handlers = openLinking({
      devices: host,
      servers: { registry: host.registry, enroll: guest.service.enroll.bind(guest.service) },
      settings: { get: () => DEFAULT_SETTINGS, changeWith: vi.fn() },
      profile: { setNickname: vi.fn(), setPicture: vi.fn(), picture: vi.fn() },
      links: { take: () => null, wasOpened: () => false } as never,
      dialogs: { compare: vi.fn(), joinRelay: vi.fn() },
      changed: vi.fn(),
      notify: vi.fn(),
    });
    expect(await handlers.start()).toEqual({ outcome: 'noRelay' });
    expect(handlers.state()).toBeNull();
    expect(handlers.takeLink()).toBeNull();
  });
});
