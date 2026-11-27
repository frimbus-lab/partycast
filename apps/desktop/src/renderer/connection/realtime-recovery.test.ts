import type { ServerFrame } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import type { Result, ServerProbe } from '../../shared/servers';
import { FakeClock } from '../test-support/clock';
import { type FakeSocket, FakeSockets } from '../test-support/sockets';
import { AttemptGate } from './attempts';
import { backoffDelay } from './backoff';
import { CATCH_UP_FALLBACK_MS, PING_INTERVAL_MS, PONG_TIMEOUT_MS } from './heartbeat';
import { RealtimeClient } from './realtime';
import { CONNECT_TIMEOUT_MS, FOCUS_RETRY_AFTER_MS, type RealtimeStatus } from './realtime-status';

const ORIGIN = 'https://amigos.example.com';
const PROBE: ServerProbe = { softwareVersion: '1.0.0', protocol: { min: 1, max: 1 }, media: [] };

interface Options {
  readonly probe?: Result<ServerProbe>;
  readonly gate?: AttemptGate;
  readonly clock?: FakeClock;
  readonly sockets?: FakeSockets;
}

function setup(options: Options = {}) {
  const clock = options.clock ?? new FakeClock();
  const sockets = options.sockets ?? new FakeSockets();
  const statuses: RealtimeStatus[] = [];
  const network = { online: true };
  const probe = vi.fn(() => Promise.resolve(options.probe ?? { ok: true as const, value: PROBE }));
  const client = new RealtimeClient({
    origin: ORIGIN,
    session: { token: () => Promise.resolve({ ok: true, token: 't' }), refresh: vi.fn() },
    openSocket: sockets.open,
    clock,
    random: () => 0.5,
    onFrame: () => undefined,
    onStatus: (status) => statuses.push(status),
    online: () => network.online,
    probe,
    ...(options.gate ? { gate: options.gate } : {}),
  });
  const last = () => statuses.at(-1);
  return { client, clock, sockets, statuses, last, network, probe };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const ready = (seq = 1): ServerFrame => ({
  type: 'ready',
  member: build('Member'),
  online: [],
  cursor: { epoch: 'e', seq },
  resumed: false,
});

function lastPing(socket: FakeSocket): number {
  const ping = socket.sent.findLast((frame) => frame.type === 'ping');
  if (ping?.type !== 'ping') {
    throw new Error('no ping sent');
  }
  return ping.nonce;
}

async function connected(options: Options = {}) {
  const context = setup(options);
  context.client.start();
  await tick();
  context.sockets.last.open();
  context.sockets.last.receive(ready());
  return context;
}

describe('RealtimeClient pings', () => {
  it('pings right after ready, is caught up on the answer, then measures round trips', async () => {
    const { sockets, clock, client, last } = await connected();
    expect(last()).toEqual({ state: 'connected', since: clock.now(), caughtUp: false });
    clock.advance(500);
    sockets.last.receive({ type: 'pong', nonce: lastPing(sockets.last) });
    expect(last()).toMatchObject({ state: 'connected', caughtUp: true });
    // The barrier's answer waited for the replay: it is no round trip.
    expect(client.stats.getSnapshot().samples).toEqual([]);
    clock.advance(PING_INTERVAL_MS);
    expect(sockets.last.sent.filter((frame) => frame.type === 'ping')).toHaveLength(2);
    clock.advance(42);
    sockets.last.receive({ type: 'pong', nonce: lastPing(sockets.last) });
    expect(client.stats.getSnapshot().samples).toEqual([{ at: clock.now(), ms: 42 }]);
  });

  it('ignores a pong it did not ask for', async () => {
    const { sockets, last } = await connected();
    sockets.last.receive({ type: 'pong', nonce: lastPing(sockets.last) + 1 });
    expect(last()).toMatchObject({ caughtUp: false });
  });

  it('takes an older server that never answers as caught up, and never calls it dead', async () => {
    const { sockets, clock, last } = await connected();
    clock.advance(CATCH_UP_FALLBACK_MS);
    expect(last()).toMatchObject({ state: 'connected', caughtUp: true });
    clock.advance(PONG_TIMEOUT_MS * 10);
    expect(last()?.state).toBe('connected');
    expect(sockets.last.sent.filter((frame) => frame.type === 'ping')).toHaveLength(1);
  });

  it('reconnects when a server that answered pings stops answering', async () => {
    const { sockets, clock, last } = await connected();
    sockets.last.receive({ type: 'pong', nonce: lastPing(sockets.last) });
    clock.advance(PING_INTERVAL_MS);
    const lostAt = clock.now() + PONG_TIMEOUT_MS;
    clock.advance(PONG_TIMEOUT_MS);
    expect(last()).toMatchObject({ state: 'reconnecting', since: lostAt, problem: 'lost' });
    expect(sockets.opened[0]?.closedByClient?.code).toBe(1000);
  });

  it('checks a live connection when the system wakes, but not on focus', async () => {
    const { sockets, clock, client } = await connected();
    sockets.last.receive({ type: 'pong', nonce: lastPing(sockets.last) });
    clock.advance(PONG_TIMEOUT_MS);
    const pings = () => sockets.last.sent.filter((frame) => frame.type === 'ping').length;
    client.wake('focus');
    clock.advance(0);
    expect(pings()).toBe(1);
    client.wake('resume');
    clock.advance(0);
    expect(pings()).toBe(2);
  });
});

describe('RealtimeClient outages', () => {
  it('keeps the outage start across attempts and says when it retries', async () => {
    const { sockets, clock, last } = await connected();
    sockets.last.closeWith(1006);
    const since = clock.now();
    const delay = backoffDelay(0, 0.5);
    expect(last()).toEqual({
      state: 'reconnecting',
      since,
      attempt: 1,
      retryAt: since + delay,
      problem: 'lost',
    });
    clock.advance(delay);
    expect(last()).toMatchObject({ since, retryAt: undefined });
    await tick();
    sockets.last.closeWith(1006);
    expect(last()).toMatchObject({
      since,
      attempt: 2,
      retryAt: clock.now() + backoffDelay(1, 0.5),
    });
  });

  it.each([
    [{ ok: false, reason: 'server_down' } as const, 'server_down'],
    [{ ok: false, reason: 'unreachable' } as const, 'unreachable'],
    [{ ok: true, value: PROBE } as const, 'lost'],
  ])('classifies a failed attempt by probing the server: %o', async (probe, problem) => {
    const { client, sockets, last } = setup({ probe });
    client.start();
    await tick();
    sockets.last.closeWith(1006);
    await tick();
    expect(last()).toMatchObject({ state: 'reconnecting', problem });
  });

  it('says offline without probing when the system has no network', async () => {
    const { client, sockets, last, network, probe } = setup();
    network.online = false;
    client.start();
    await tick();
    sockets.last.closeWith(1006);
    expect(last()).toMatchObject({ state: 'reconnecting', problem: 'offline' });
    expect(probe).not.toHaveBeenCalled();
  });

  it('stops when a probe finds something no retry can fix', async () => {
    const { client, sockets, last, clock } = setup({
      probe: { ok: false, reason: 'fingerprint_mismatch' },
    });
    client.start();
    await tick();
    sockets.last.closeWith(1006);
    await tick();
    expect(last()).toEqual({ state: 'failed', failure: { reason: 'fingerprint_mismatch' } });
    expect(clock.pending()).toEqual([]);
  });

  it('gives up on an attempt that does not reach ready in time', async () => {
    const { client, sockets, clock, last } = setup();
    client.start();
    await tick();
    sockets.last.open();
    clock.advance(CONNECT_TIMEOUT_MS);
    expect(last()?.state).toBe('reconnecting');
    expect(sockets.last.closedByClient?.code).toBe(1000);
  });
});

describe('RealtimeClient wakes', () => {
  async function waiting() {
    const context = await connected();
    // Several failures in a row, so the wait has grown.
    for (let failures = 0; failures < 4; failures += 1) {
      context.sockets.last.closeWith(1006);
      context.clock.advance(context.clock.pending()[0] ?? 0);
      await tick();
    }
    context.sockets.last.closeWith(1006);
    return context;
  }

  it('retries at once, with a fresh backoff, when the network comes back', async () => {
    const { client, sockets, clock } = await waiting();
    const opened = sockets.opened.length;
    client.wake('online');
    await tick();
    expect(sockets.opened).toHaveLength(opened + 1);
    sockets.last.closeWith(1006);
    expect(clock.pending()).toContain(backoffDelay(0, 0.5));
  });

  it('retries on focus only if the last attempt is not recent', async () => {
    const { client, sockets, clock } = await waiting();
    const opened = sockets.opened.length;
    client.wake('focus');
    await tick();
    expect(sockets.opened).toHaveLength(opened);
    clock.advance(FOCUS_RETRY_AFTER_MS);
    client.wake('focus');
    await tick();
    expect(sockets.opened).toHaveLength(opened + 1);
  });

  it('says offline as soon as the system loses the network', async () => {
    const { client, last } = await waiting();
    client.wake('offline');
    expect(last()).toMatchObject({ state: 'reconnecting', problem: 'offline' });
  });

  it('retries now on request without forgetting when the outage began', async () => {
    const { client, sockets, last } = await waiting();
    const since = last()?.state === 'reconnecting' ? last() : undefined;
    const opened = sockets.opened.length;
    client.retry();
    await tick();
    expect(sockets.opened).toHaveLength(opened + 1);
    expect(last()).toMatchObject({ retryAt: undefined, since: (since as { since: number }).since });
  });
});

describe('AttemptGate across clients', () => {
  it('holds a second server back until the first attempt ends', async () => {
    const gate = new AttemptGate(1);
    const clock = new FakeClock();
    const sockets = new FakeSockets();
    const first = setup({ gate, clock, sockets });
    const second = setup({ gate, clock, sockets });
    first.client.start();
    second.client.start();
    await tick();
    expect(sockets.opened).toHaveLength(1);
    sockets.last.open();
    sockets.last.receive(ready());
    await tick();
    expect(sockets.opened).toHaveLength(2);
  });
});

describe('RealtimeClient back online', () => {
  it('stops saying offline once the system has the network again', async () => {
    const { client, sockets, last, network } = setup();
    network.online = false;
    client.start();
    await tick();
    sockets.last.closeWith(1006);
    expect(last()).toMatchObject({ problem: 'offline' });
    network.online = true;
    client.wake('online');
    expect(last()).toMatchObject({ problem: 'lost', retryAt: undefined });
  });
});
