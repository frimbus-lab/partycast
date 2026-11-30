import { build, buildList } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import type { HttpResponse } from '../connection/ports';
import { hello, ok, SERVER, setup, tick } from '../test-support/connection';
import { ServerConnection } from './server-connection';
import { ServerConnections } from './server-connections';
import { TYPING_TTL_MS } from './server-state';

const snapshot = {
  members: buildList('Member', 2).map((member, index) => ({ ...member, id: index + 1 })),
  channels: [build('Channel', { id: 1, kind: 'text', position: 0, lastMessageId: 5 })],
  readStates: [build('ReadState', { channelId: 1, lastReadId: 3 })],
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

  it('tells listeners which events a resumed stream replays, and which are live', async () => {
    const { ports, sockets, answer, clock } = setup();
    const connection = new ServerConnection(SERVER, ports);
    const seen: string[] = [];
    connection.onFrame((frame, origin) => seen.push(`${frame.type}:${origin.replayed}`));
    connection.start();
    await tick();
    sockets.last.open();
    sockets.last.receive(hello());
    await answerSnapshot(answer);
    sockets.last.receive({ type: 'typing', seq: 1, channelId: 1, memberId: 2 });
    sockets.last.closeWith(1006);
    clock.advance(60_000);
    await tick();
    sockets.last.open();
    // Missed while away: the events up to the new ready's cursor (realtime.md §2).
    sockets.last.receive(hello(true, 3));
    sockets.last.receive({ type: 'typing', seq: 2, channelId: 1, memberId: 2 });
    sockets.last.receive({ type: 'typing', seq: 3, channelId: 1, memberId: 2 });
    sockets.last.receive({ type: 'typing', seq: 4, channelId: 1, memberId: 2 });
    expect(seen).toEqual([
      'ready:false',
      'typing:false',
      'ready:false',
      'typing:true',
      'typing:true',
      'typing:false',
    ]);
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
    // The members, channels, read states and the server's profile, once.
    expect(fetch).toHaveBeenCalledTimes(4);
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
      media: [],
    };
    const connection = connections.add(session);
    expect(connections.add(session)).toBe(connection);
    await tick();
    sockets.last.open();
    expect(sockets.last.sent[0]).toEqual({ type: 'hello', token: 'joined' });
    expect(signIn).not.toHaveBeenCalled();
  });
});
