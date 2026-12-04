// The rules of reaching a server by its address that the service's tests do not reach
// (joining.md §4): the limit on contacting servers, and a pin that no longer matches.

import { describe, expect, it, vi } from 'vitest';

import { FakeServer } from '../test-support/fake-server';
import { RateLimit } from './rate-limit';
import { type ReachPorts, reachServer } from './reach';

const ORIGIN = 'https://amigos.example.com';
const BY_ADDRESS = { address: ORIGIN, fingerprint: '' };

function ports(server: FakeServer, over: Partial<ReachPorts> = {}): ReachPorts {
  return {
    network: server,
    limit: new RateLimit(10, 60_000),
    pinned: () => undefined,
    forgotten: () => false,
    confirm: () => Promise.resolve(true),
    ...over,
  };
}

describe('reachServer', () => {
  it('contacts no server once the limit is spent, pinned or not', async () => {
    const server = new FakeServer(ORIGIN);
    const spent = { limit: new RateLimit(0, 60_000) };
    const limited = { ok: false, reason: 'rate_limited' };
    expect(await reachServer(ports(server, spent), BY_ADDRESS)).toMatchObject(limited);
    const pinned = { ...spent, pinned: () => server.fingerprint };
    expect(await reachServer(ports(server, pinned), BY_ADDRESS)).toMatchObject(limited);
  });

  it('reads a pinned server with another key, or another fingerprint given, as a conflict', async () => {
    const server = new FakeServer(ORIGIN);
    const other = new FakeServer(ORIGIN).fingerprint;
    const confirm = vi.fn(() => Promise.resolve(true));
    const pinned = ports(server, { pinned: () => other, confirm });
    const conflict = { ok: false, reason: 'pin_conflict' };
    expect(await reachServer(pinned, BY_ADDRESS)).toMatchObject(conflict);
    const given = { address: ORIGIN, fingerprint: server.fingerprint };
    expect(await reachServer(pinned, given)).toMatchObject(conflict);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('opens a pinned server without asking, and says when an origin is pinned again', async () => {
    const server = new FakeServer(ORIGIN);
    const confirm = vi.fn(() => Promise.resolve(true));
    const known = ports(server, { pinned: () => server.fingerprint, confirm });
    expect(await reachServer(known, BY_ADDRESS)).toMatchObject({
      ok: true,
      value: { known: true },
    });
    expect(confirm).not.toHaveBeenCalled();
    const again = ports(server, { forgotten: () => true, confirm });
    expect(await reachServer(again, BY_ADDRESS)).toMatchObject({
      ok: true,
      value: { known: false },
    });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ repin: true, given: false }));
  });
});
