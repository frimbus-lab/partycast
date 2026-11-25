// A test community with fixed, readable data for the visual scenarios: the app joins it
// for real, loads its members and channels over HTTP and connects to its realtime
// endpoint. The data is hand-written on purpose: screenshot baselines need values that
// never change, which generated factories cannot promise as the schema evolves.

import type { ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';

import { reply, startTestServer, type TestServer } from './test-server';
import { acceptWebSocket } from './websocket';

/** 2026-01-15, so member dates are stable. */
const JOINED_AT = 1_768_478_400;

export const COMMUNITY = {
  name: 'Os Amigos',
  me: { id: 1, nickname: 'Ana', role: 'owner', joinedAt: JOINED_AT },
  members: [
    { id: 1, nickname: 'Ana', role: 'owner', joinedAt: JOINED_AT },
    { id: 2, nickname: 'Bruno', role: 'admin', joinedAt: JOINED_AT },
    { id: 3, nickname: 'Carla', role: 'member', joinedAt: JOINED_AT },
    { id: 4, nickname: 'Diego', role: 'moderator', joinedAt: JOINED_AT },
    { id: 5, nickname: 'Elis', role: 'member', joinedAt: JOINED_AT },
  ],
  online: [1, 2, 4],
  channels: [
    { id: 1, name: 'general', kind: 'text', position: 0, lastMessageId: 40 },
    { id: 2, name: 'game-night', kind: 'text', position: 1, lastMessageId: 52 },
    { id: 3, name: 'clips', kind: 'text', position: 2, lastMessageId: 12 },
    { id: 4, name: 'off-topic', kind: 'text', position: 3 },
  ],
  readStates: [
    { channelId: 1, lastReadId: 40, mentions: 0 },
    { channelId: 2, lastReadId: 47, mentions: 2 },
    { channelId: 3, lastReadId: 12, mentions: 0 },
    { channelId: 4, mentions: 0 },
  ],
} as const;

export interface CommunityOptions {
  readonly port?: number;
  /** Fixes the server key, and so the fingerprint shown on screen. */
  readonly seed?: Uint8Array;
}

/** Starts the community; the same port with another seed models a reinstalled server. */
export async function startCommunityServer(options: CommunityOptions = {}): Promise<TestServer> {
  const json = (value: unknown) => (_url: URL, _request: unknown, response: ServerResponse) =>
    reply(response, 200, value);
  const server = await startTestServer({
    name: COMMUNITY.name,
    member: COMMUNITY.me,
    ...options,
    routes: {
      '/api/v1/me': json(COMMUNITY.me),
      '/api/v1/members': json(COMMUNITY.members),
      '/api/v1/channels': json(COMMUNITY.channels),
      '/api/v1/read-states': json(COMMUNITY.readStates),
    },
  });
  const upgraded = acceptRealtime(server);
  return {
    ...server,
    close: () => {
      // Upgraded sockets are no longer the HTTP server's to close.
      for (const socket of upgraded) {
        socket.destroy();
      }
      return server.close();
    },
  };
}

/** Answers each realtime `hello` with `ready`; returns the open sockets. */
function acceptRealtime(server: TestServer): Set<Duplex> {
  const upgraded = new Set<Duplex>();
  server.http.on('upgrade', (request, socket) => {
    upgraded.add(socket);
    socket.on('close', () => upgraded.delete(socket));
    acceptWebSocket(request, socket, (text, client) => {
      if ((JSON.parse(text) as { type?: string }).type === 'hello') {
        const cursor = { epoch: 'fixture', seq: 0 };
        const { me: member, online } = COMMUNITY;
        client.send(JSON.stringify({ type: 'ready', member, online, cursor, resumed: false }));
      }
    });
  });
  return upgraded;
}
