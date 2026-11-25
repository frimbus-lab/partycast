import type { ServerFrame } from '@partycast/protocol';
import { build, buildList } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import type { Result, ServerSession } from '../../shared/servers';
import type { ConnectionPorts, HttpResponse } from '../connection/ports';
import { FakeClock } from '../test-support/clock';
import { FakeSockets } from '../test-support/sockets';
import { ServerConnection } from './server-connection';
import { ServerConnections } from './server-connections';
import { TYPING_TTL_MS } from './server-state';

const SERVER = {
  origin: 'https://amigos.example.com',
  fingerprint: 'pc1-x',
  name: 'Os Amigos',
  addedAt: 0,
};

interface Deferred {
  resolve(response: HttpResponse): void;
}

const ok = (body: unknown): HttpResponse => ({
  status: 200,
  headers: { get: () => null },
  text: () => Promise.resolve(JSON.stringify(body)),
});

function setup() {
  const clock = new FakeClock();
  const sockets = new FakeSockets();
  const pending = new Map<string, Deferred[]>();
  const fetch = vi.fn((url: string) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    return new Promise<HttpResponse>((resolve) => {
      pending.set(path, [...(pending.get(path) ?? []), { resolve }]);
    });
  });
  const signIn = vi.fn(
    (): Promise<Result<ServerSession>> =>
      Promise.resolve({
        ok: true,
        value: { server: SERVER, token: 't', expiresAt: 2 ** 40, member: build('Member') },
      }),
  );
  const ports: ConnectionPorts = {
    fetch,
    openSocket: sockets.open,
    clock,
    random: () => 0.5,
    signIn,
  };
  /** Answers the oldest request for `path`. */
  const answer = (path: string, response: HttpResponse) => {
    const [first, ...rest] = pending.get(path) ?? [];
    pending.set(path, rest);
    first?.resolve(response);
  };
  return { ports, sockets, clock, fetch, signIn, answer };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function hello(resumed = false, seq = 0): ServerFrame {
  return {
    type: 'ready',
    member: build('Member', { id: 1 }),
    online: [1],
    cursor: { epoch: 'e', seq },
    resumed,
  };
}

const snapshot = {
  members: buildList('Member', 2).map((member, index) => ({ ...member, id: index + 1 })),
  channels: [build('Channel', { id: 1, position: 0 })],
  readStates: [build('ReadState', { channelId: 1 })],
};

async function answerSnapshot(answer: ReturnType<typeof setup>['answer']) {
  await tick();
  answer('/members', ok(snapshot.members));
  answer('/channels', ok(snapshot.channels));
  answer('/read-states', ok(snapshot.readStates));
  await tick();
}

describe('ServerConnection', () => {
  it('loads the snapshot after ready, then applies events that arrived meanwhile', async () => {
    const { ports, sockets, answer } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    const seen: string[] = [];
    connection.onFrame((frame) => seen.push(frame.type));
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    sockets.last.receive({ type: 'presence', seq: 1, memberId: 2, online: true });
    expect(connection.getState()).toMatchObject({ synced: false, status: { state: 'connected' } });
    expect(connection.getState().online.has(2)).toBe(false);
    await answerSnapshot(answer);
    const state = connection.getState();
    expect(state.synced).toBe(true);
    expect([...state.members.keys()]).toEqual([1, 2]);
    expect(state.online).toEqual(new Set([1, 2]));
    expect(state.channels).toEqual(snapshot.channels);
    expect(seen).toEqual(['ready', 'presence']);
  });

  it('skips the snapshot when the stream resumed', async () => {
    const { ports, sockets, answer, fetch, clock } = setup();
    const connection = new ServerConnection(SERVER, ports);
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    await answerSnapshot(answer);
    sockets.last.closeWith(1006);
    clock.advance(60_000);
    await tick();
    sockets.last.open();
    sockets.last.receive(hello(true));
    sockets.last.receive({ type: 'presence', seq: 1, memberId: 2, online: true });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(connection.getState().online.has(2)).toBe(true);
  });

  it('reconnects when the snapshot fails for a passing reason, and stops for a lasting one', async () => {
    const { ports, sockets, answer } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    await tick();
    answer('/members', {
      ...ok(''),
      status: 503,
      text: () => Promise.resolve('{"error":"busy","message":""}'),
    });
    answer('/channels', ok([]));
    answer('/read-states', ok([]));
    await tick();
    expect(connection.getState().status.state).toBe('reconnecting');

    const lasting = setup();
    const other = new ServerConnection(SERVER, lasting.ports, { token: 't', expiresAt: 2 ** 40 });
    other.start();
    await tick();
    lasting.sockets.last.open();
    lasting.sockets.last.receive(hello());
    await tick();
    lasting.answer('/members', ok([]));
    lasting.answer('/channels', {
      ...ok(''),
      status: 403,
      text: () => Promise.resolve('{"error":"not_a_member","message":""}'),
    });
    lasting.answer('/read-states', ok([]));
    await tick();
    expect(other.getState().status).toEqual({
      state: 'failed',
      failure: { reason: 'not_a_member' },
    });
  });

  it('notifies subscribers, sends typing and retries on request', async () => {
    const { ports, sockets } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    const listener = vi.fn();
    const unsubscribe = connection.subscribe(listener);
    connection.start();
    expect(listener).toHaveBeenCalled();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    expect(connection.typing(1)).toBe(true);
    unsubscribe();
    listener.mockClear();
    connection.retry();
    expect(listener).not.toHaveBeenCalled();
    connection.stop();
    expect(connection.getState().status.state).toBe('stopped');
  });

  it('drops a snapshot that arrives after the connection stopped', async () => {
    const { ports, sockets, answer } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    connection.stop();
    await answerSnapshot(answer);
    expect(connection.getState().synced).toBe(false);
  });
});

describe('untrusted server data', () => {
  async function readyAndAnswer(answers: Record<string, HttpResponse>) {
    const context = setup();
    const connection = new ServerConnection(SERVER, context.ports, {
      token: 't',
      expiresAt: 2 ** 40,
    });
    connection.start();
    await tick();
    context.sockets.last.open();
    context.sockets.last.receive(hello());
    await tick();
    for (const [path, response] of Object.entries(answers)) {
      context.answer(path, response);
    }
    await tick();
    return { ...context, connection };
  }

  it.each([
    ['a list that is not one', { '/members': ok({ members: [] }) }],
    [
      'a member without an id',
      { '/members': ok([{ nickname: 'Ana', role: 'member', joinedAt: 0 }]) },
    ],
    [
      'a channel with a text id',
      { '/channels': ok([{ id: '1', name: 'g', kind: 'text', position: 0 }]) },
    ],
    [
      'a read state with negative mentions',
      { '/read-states': ok([{ channelId: 1, mentions: -1 }]) },
    ],
  ])('stops with unexpected on %s in the snapshot', async (_name, broken) => {
    const answers = {
      '/members': ok(snapshot.members),
      '/channels': ok(snapshot.channels),
      '/read-states': ok(snapshot.readStates),
      ...broken,
    };
    const { connection } = await readyAndAnswer(answers);
    expect(connection.getState().status).toEqual({
      state: 'failed',
      failure: { reason: 'unexpected' },
    });
    expect(connection.getState().synced).toBe(false);
  });

  it('stops with unexpected when an event cannot be applied', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { connection, sockets } = await readyAndAnswer({
      '/members': ok(snapshot.members),
      '/channels': ok(snapshot.channels),
      '/read-states': ok(snapshot.readStates),
    });
    sockets.last.receive({ type: 'memberUpdated', seq: 1 });
    expect(connection.getState().status).toEqual({
      state: 'failed',
      failure: { reason: 'unexpected' },
    });
    expect(sockets.last.closedByClient?.code).toBe(1000);
  });
});

describe('seams for the chat views', () => {
  it('announces a resync once the snapshot is in, but not after a resume', async () => {
    const { ports, sockets, answer, clock } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    const resynced = vi.fn();
    connection.onResync(resynced);
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    expect(resynced).not.toHaveBeenCalled();
    await answerSnapshot(answer);
    expect(resynced).toHaveBeenCalledOnce();
    sockets.last.closeWith(1006);
    clock.advance(60_000);
    await tick();
    sockets.last.open();
    sockets.last.receive(hello(true));
    expect(resynced).toHaveBeenCalledOnce();
  });

  it('drops typing indicators when they expire, telling subscribers', async () => {
    const { ports, sockets, answer, clock } = setup();
    const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    await answerSnapshot(answer);
    sockets.last.receive({ type: 'typing', seq: 1, channelId: 1, memberId: 2 });
    expect(connection.getState().typing.get(1)?.has(2)).toBe(true);
    const listener = vi.fn();
    connection.subscribe(listener);
    clock.advance(TYPING_TTL_MS);
    expect(listener).toHaveBeenCalled();
    expect(connection.getState().typing.size).toBe(0);
    connection.stop();
    expect(clock.pending()).toEqual([]);
  });
});

describe('ServerConnections', () => {
  it('keeps one connection per joined server', async () => {
    const { ports, sockets, signIn } = setup();
    const connections = new ServerConnections(ports);
    const other = { ...SERVER, origin: 'https://other.example.com' };
    connections.sync([SERVER, other]);
    connections.sync([SERVER, other]);
    await tick();
    expect(sockets.opened.map((socket) => socket.url)).toEqual([
      'wss://amigos.example.com/api/v1/realtime',
      'wss://other.example.com/api/v1/realtime',
    ]);
    const kept = connections.get(SERVER.origin);
    connections.sync([SERVER]);
    expect(connections.get(other.origin)).toBeUndefined();
    expect(connections.get(SERVER.origin)).toBe(kept);
    expect(sockets.opened[1]?.closedByClient).toBeDefined();
    connections.stopAll();
    expect(connections.get(SERVER.origin)).toBeUndefined();
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('connects with the session a join returned, without signing in again', async () => {
    const { ports, sockets, signIn } = setup();
    const connections = new ServerConnections(ports);
    const session = {
      server: SERVER,
      token: 'joined',
      expiresAt: 2 ** 40,
      member: build('Member'),
    };
    const connection = connections.add(session);
    expect(connections.add(session)).toBe(connection);
    await tick();
    sockets.last.open();
    expect(sockets.last.sent[0]).toEqual({ type: 'hello', token: 'joined' });
    expect(signIn).not.toHaveBeenCalled();
  });
});
