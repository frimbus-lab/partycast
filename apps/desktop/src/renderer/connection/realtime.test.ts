import { fc, test } from '@fast-check/vitest';
import { CLOSE, type ServerFrame } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { FakeClock } from '../test-support/clock';
import { eventStream } from '../test-support/frames';
import { type FakeSocket, FakeSockets } from '../test-support/sockets';
import { BACKOFF_CAP_MS, backoffDelay } from './backoff';
import { RealtimeClient } from './realtime';
import {
  MAX_PROTOCOL_CLOSES,
  type RealtimeStatus,
  realtimeUrl,
  STABLE_AFTER_MS,
  TYPING_INTERVAL_MS,
} from './realtime-status';
import type { TokenResult } from './session';

const ORIGIN = 'https://amigos.example.com';

/** A session double handing out `token-1`, `token-2`… on each refresh. */
function fakeSession() {
  let issued = 1;
  const session = {
    refreshes: 0,
    rejected: [] as (string | undefined)[],
    next: undefined as TokenResult | undefined,
    token: () =>
      Promise.resolve<TokenResult>(session.next ?? { ok: true, token: `token-${issued}` }),
    refresh: (rejected: string | undefined) => {
      session.refreshes += 1;
      session.rejected.push(rejected);
      issued += 1;
      return session.token();
    },
  };
  return session;
}

function setup(random = 0.5) {
  const clock = new FakeClock();
  const sockets = new FakeSockets();
  const session = fakeSession();
  const frames: ServerFrame[] = [];
  const statuses: RealtimeStatus[] = [];
  const client = new RealtimeClient({
    origin: ORIGIN,
    session,
    openSocket: sockets.open,
    clock,
    random: () => random,
    onFrame: (frame) => frames.push(frame),
    onStatus: (status) => statuses.push(status),
  });
  const status = () => statuses.at(-1)?.state;
  return { client, clock, sockets, session, frames, statuses, status };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** What the client sent, without its pings. */
const withoutPings = (socket: FakeSocket) => socket.sent.filter((frame) => frame.type !== 'ping');

function ready(seq: number, resumed = false, epoch = 'epoch-1'): ServerFrame {
  return { type: 'ready', member: build('Member'), online: [], cursor: { epoch, seq }, resumed };
}

const presence = (seq: number): ServerFrame => ({
  type: 'presence',
  seq,
  memberId: 2,
  online: true,
});

/** Starts the client and completes one connection up to `ready` at `seq`. */
async function connected(seq = 10) {
  const context = setup();
  context.client.start();
  await tick();
  context.sockets.last.open();
  context.sockets.last.receive(ready(seq));
  return context;
}

describe('RealtimeClient', () => {
  it('connects to the realtime URL and says hello with the token', async () => {
    const { client, sockets, status } = setup();
    client.start();
    expect(status()).toBe('connecting');
    await tick();
    expect(sockets.last.url).toBe('wss://amigos.example.com/api/v1/realtime');
    sockets.last.open();
    expect(sockets.last.sent).toEqual([{ type: 'hello', token: 'token-1' }]);
    expect(realtimeUrl('http://localhost:8480')).toBe('ws://localhost:8480/api/v1/realtime');
  });

  it('is connected on ready, and hands on ready then new events in order', async () => {
    const { frames, sockets, status, client } = await connected(10);
    expect(status()).toBe('connected');
    sockets.last.receive(presence(11));
    sockets.last.receive(presence(14));
    expect(frames.map((frame) => frame.type)).toEqual(['ready', 'presence', 'presence']);
    expect(client.position).toEqual({ epoch: 'epoch-1', seq: 14 });
  });

  test.prop([eventStream])('applies each event of a stream once, in order', async (events) => {
    const { frames, sockets } = await connected(0);
    for (const event of [...events, ...events]) {
      sockets.last.receive(event);
    }
    expect(frames.slice(1)).toEqual(events);
  });

  it('ignores unknown frames, broken frames and events before ready', async () => {
    const { client, sockets, frames } = setup();
    client.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(presence(1));
    sockets.last.receive('{"type":"voiceStarted","seq":2}');
    sockets.last.receive('}{');
    sockets.last.receive(ready(5));
    sockets.last.receive({ type: 'streamStarted', seq: 6, stream: {} });
    sockets.last.receive(presence(7));
    expect(frames.map((frame) => frame.type)).toEqual(['ready', 'presence']);
  });

  it('resumes from its cursor after a network failure, with backoff', async () => {
    const { sockets, clock, frames, status, client } = await connected(10);
    sockets.last.receive(presence(12));
    sockets.last.closeWith(1006);
    expect(status()).toBe('reconnecting');
    expect(clock.pending()).toEqual([backoffDelay(0, 0.5)]);
    clock.advance(backoffDelay(0, 0.5));
    await tick();
    sockets.last.open();
    expect(sockets.last.sent).toEqual([
      { type: 'hello', token: 'token-1', resume: { epoch: 'epoch-1', seq: 12 } },
    ]);
    // Resumed: the missed events follow, numbered after the cursor though `ready.cursor` is newer.
    sockets.last.receive(ready(20, true));
    sockets.last.receive(presence(13));
    sockets.last.receive(presence(20));
    expect(frames.map((frame) => ('seq' in frame ? frame.seq : 'ready'))).toEqual([
      'ready',
      12,
      'ready',
      13,
      20,
    ]);
    expect(client.position).toEqual({ epoch: 'epoch-1', seq: 20 });
  });

  it('starts over from ready.cursor when the server could not resume', async () => {
    const { sockets, clock, client } = await connected(10);
    sockets.last.closeWith(1001);
    clock.advance(BACKOFF_CAP_MS);
    await tick();
    sockets.last.open();
    sockets.last.receive(ready(3, false, 'epoch-2'));
    expect(client.position).toEqual({ epoch: 'epoch-2', seq: 3 });
  });

  it('backs off further with each failed attempt, with jitter, and resets once stable', async () => {
    const { client, sockets, clock } = setup(0.25);
    client.start();
    const delays: number[] = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      await tick();
      sockets.last.closeWith(1006);
      delays.push(clock.pending()[0] ?? -1);
      clock.advance(delays.at(-1) ?? 0);
    }
    expect(delays).toEqual([0, 1, 2, 3, 4, 5, 6].map((attempt) => backoffDelay(attempt, 0.25)));
    // A connection that drops soon after `ready` keeps backing off…
    await tick();
    sockets.last.open();
    sockets.last.receive(ready(1));
    clock.advance(STABLE_AFTER_MS - 1);
    sockets.last.closeWith(1006);
    expect(clock.pending()).toEqual([backoffDelay(7, 0.25)]);
    // …and one that stays up for the stable period starts over.
    clock.advance(backoffDelay(7, 0.25));
    await tick();
    sockets.last.open();
    sockets.last.receive(ready(1));
    clock.advance(STABLE_AFTER_MS);
    sockets.last.closeWith(1006);
    expect(clock.pending()).toEqual([backoffDelay(0, 0.25)]);
  });

  it('signs in again at once on 4001, and stops if the new token is refused too', async () => {
    const { sockets, session, status, statuses } = await connected();
    sockets.last.closeWith(CLOSE.unauthorized);
    await tick();
    expect(session.refreshes).toBe(1);
    expect(session.rejected).toEqual(['token-1']);
    sockets.last.open();
    expect(sockets.last.sent[0]).toMatchObject({ type: 'hello', token: 'token-2' });
    sockets.last.closeWith(CLOSE.unauthorized);
    expect(statuses.at(-1)).toEqual({ state: 'failed', failure: { reason: 'unauthorized' } });
    expect(status()).toBe('failed');
    expect(sockets.opened).toHaveLength(2);
  });

  it('signs in again on a later 4001 too, once a new token was accepted', async () => {
    const { sockets, session, status } = await connected();
    sockets.last.closeWith(CLOSE.unauthorized);
    await tick();
    sockets.last.open();
    sockets.last.receive(ready(11));
    // The second token expires in its turn: one refusal, not the second in a row.
    sockets.last.closeWith(CLOSE.unauthorized);
    await tick();
    expect(session.refreshes).toBe(2);
    expect(status()).not.toBe('failed');
    sockets.last.open();
    expect(sockets.last.sent[0]).toMatchObject({ type: 'hello', token: 'token-3' });
  });

  it('resumes from its cursor on 4002, with growing delays if it keeps falling behind', async () => {
    const { sockets, clock } = await connected(8);
    sockets.last.closeWith(CLOSE.lagging);
    expect(clock.pending()).toEqual([backoffDelay(0, 0.5)]);
    clock.advance(backoffDelay(0, 0.5));
    await tick();
    sockets.last.open();
    expect(sockets.last.sent[0]).toMatchObject({ resume: { epoch: 'epoch-1', seq: 8 } });
    sockets.last.receive(ready(9, true));
    sockets.last.closeWith(CLOSE.lagging);
    expect(clock.pending()).toEqual([backoffDelay(1, 0.5)]);
  });

  it('retries a 4003 with backoff, but stops after repeated ones', async () => {
    const { sockets, clock, statuses } = await connected();
    for (let close = 1; close < MAX_PROTOCOL_CLOSES; close += 1) {
      sockets.last.closeWith(CLOSE.protocol);
      expect(statuses.at(-1)?.state).toBe('reconnecting');
      clock.advance(BACKOFF_CAP_MS);
      await tick();
    }
    sockets.last.closeWith(CLOSE.protocol);
    expect(statuses.at(-1)).toEqual({ state: 'failed', failure: { reason: 'protocol' } });
    expect(clock.pending()).toEqual([]);
  });

  it('stops for good when the member was kicked, banned or left (chat.md §9)', async () => {
    const closes = [
      [CLOSE.kicked, 'kicked'],
      [CLOSE.banned, 'banned'],
      [CLOSE.left, 'left'],
    ] as const;
    for (const [code, reason] of closes) {
      const { sockets, clock, statuses } = await connected();
      sockets.last.closeWith(code);
      expect(statuses.at(-1)).toEqual({ state: 'failed', failure: { reason } });
      expect(clock.pending()).toEqual([]);
    }
  });

  it('stops for good when this device was revoked (4009), after the devicesUpdated before it', async () => {
    const { sockets, clock, statuses, frames, session } = await connected();
    const devices = [build('Device', { current: false })];
    sockets.last.receive({ type: 'devicesUpdated', seq: 11, devices });
    sockets.last.closeWith(CLOSE.deviceRevoked);
    expect(frames.at(-1)).toEqual({ type: 'devicesUpdated', seq: 11, devices });
    expect(statuses.at(-1)).toEqual({ state: 'failed', failure: { reason: 'device_revoked' } });
    expect(clock.pending()).toEqual([]);
    expect(session.refreshes).toBe(0);
    expect(sockets.opened).toHaveLength(1);
  });

  it('stops on 4004 until the user retries', async () => {
    const { sockets, clock, statuses, client } = await connected();
    sockets.last.closeWith(CLOSE.tooManyConnections);
    expect(statuses.at(-1)).toEqual({
      state: 'failed',
      failure: { reason: 'too_many_connections' },
    });
    expect(clock.pending()).toEqual([]);
    client.retry();
    await tick();
    expect(sockets.opened).toHaveLength(2);
    expect(statuses.at(-1)?.state).toBe('connecting');
  });

  it('keeps retrying while sign-in fails for a passing reason, and stops for a lasting one', async () => {
    const { client, session, sockets, clock, statuses } = setup();
    session.next = { ok: false, reason: 'unreachable' };
    client.start();
    await tick();
    expect(statuses.at(-1)?.state).toBe('reconnecting');
    session.next = { ok: false, reason: 'fingerprint_mismatch' };
    clock.advance(BACKOFF_CAP_MS);
    await tick();
    expect(statuses.at(-1)).toEqual({
      state: 'failed',
      failure: { reason: 'fingerprint_mismatch' },
    });
    expect(sockets.opened).toHaveLength(0);
  });

  it('throttles typing to one frame per interval, and only while connected', async () => {
    const { client, sockets, clock } = setup();
    expect(client.typing(1)).toBe(false);
    client.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(ready(1));
    const invalid = [Number.NaN, 0, -1, 1.5, Number.POSITIVE_INFINITY];
    expect(invalid.map((id) => client.typing(id))).toEqual(invalid.map(() => false));
    expect([client.typing(1), client.typing(1), client.typing(2)]).toEqual([true, false, false]);
    clock.advance(TYPING_INTERVAL_MS - 1);
    expect(client.typing(2)).toBe(false);
    clock.advance(1);
    expect(client.typing(2)).toBe(true);
    expect(withoutPings(sockets.last).slice(1)).toEqual([
      { type: 'status', status: 'online' },
      { type: 'typing', channelId: 1 },
      { type: 'typing', channelId: 2 },
    ]);
  });

  it('reports its status on every connection, and each change while connected', async () => {
    const { client, sockets, clock } = setup();
    client.standing.status('idle');
    client.start();
    await tick();
    sockets.last.open();
    expect(sockets.last.sent).toEqual([{ type: 'hello', token: 'token-1' }]);
    sockets.last.receive(ready(1));
    expect(withoutPings(sockets.last).at(-1)).toEqual({ type: 'status', status: 'idle' });
    client.standing.status('online');
    expect(withoutPings(sockets.last).at(-1)).toEqual({ type: 'status', status: 'online' });
    sockets.last.closeWith(1006);
    client.standing.status('idle');
    clock.advance(backoffDelay(0, 0.5));
    await tick();
    sockets.last.open();
    sockets.last.receive(ready(2, true));
    expect(withoutPings(sockets.last).slice(1)).toEqual([{ type: 'status', status: 'idle' }]);
  });

  it('closes and forgets the socket on stop, ignoring its late events', async () => {
    const { client, sockets, frames, clock, status } = await connected();
    const socket = sockets.last;
    client.stop();
    expect(status()).toBe('stopped');
    expect(socket.closedByClient).toEqual({ code: 1000, reason: 'client closed' });
    socket.receive(presence(99));
    socket.closeWith(1006);
    expect(frames).toHaveLength(1);
    expect(clock.pending()).toEqual([]);
    client.reconnect();
    expect(clock.pending()).toEqual([]);
  });

  it('drops the connection and backs off on reconnect, and stops on fail', async () => {
    const { client, sockets, clock, statuses } = await connected();
    const socket = sockets.last;
    client.reconnect();
    expect(socket.closedByClient?.code).toBe(1000);
    expect(statuses.at(-1)?.state).toBe('reconnecting');
    client.fail({ reason: 'not_a_member' });
    expect(clock.pending()).toEqual([]);
    expect(statuses.at(-1)).toEqual({ state: 'failed', failure: { reason: 'not_a_member' } });
  });

  it('does not start twice', async () => {
    const { client, sockets } = setup();
    client.start();
    client.start();
    await tick();
    expect(sockets.opened).toHaveLength(1);
  });

  test.prop([fc.constantFrom(1000, 1001, 1006, 1011, 4999)])(
    'treats other closures as network failures',
    async (code) => {
      const { sockets, statuses } = await connected();
      sockets.last.closeWith(code);
      expect(statuses.at(-1)?.state).toBe('reconnecting');
    },
  );
});
