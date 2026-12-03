// A test community with fixed, readable data for the visual scenarios: the app joins it
// for real, loads its members and channels over HTTP and connects to its realtime
// endpoint. The data is hand-written on purpose: screenshot baselines need values that
// never change, which generated factories cannot promise as the schema evolves.

import type { ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { ACCESS_OFFERS, accessRoutes } from './community-access';
import { adminRoutes } from './community-admin';
import { LIMITS, matchAttachmentRoute } from './community-attachments';
import { historyPage } from './community-messages';
import { recoveryRoutes } from './community-recovery';
import {
  PROXY_DOWN_PAGE,
  type Route,
  reply,
  replyEmpty,
  startTestServer,
  type TestServer,
} from './test-server';
import { acceptWebSocket, type TestSocket } from './websocket';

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
  presences: [
    { memberId: 1, status: 'online' },
    { memberId: 2, status: 'online' },
    { memberId: 4, status: 'idle' },
  ],
  channels: [
    { id: 1, name: 'general', kind: 'text', position: 0, lastMessageId: 40 },
    { id: 2, name: 'game-night', kind: 'text', position: 1, lastMessageId: 82 },
    { id: 3, name: 'clips', kind: 'text', position: 2, lastMessageId: 12 },
    { id: 4, name: 'off-topic', kind: 'text', position: 3 },
  ],
  readStates: [
    { channelId: 1, lastReadId: 36, mentions: 0 },
    { channelId: 2, lastReadId: 52, mentions: 2 },
    { channelId: 3, lastReadId: 12, mentions: 0 },
    { channelId: 4, mentions: 0 },
  ],
} as const;

/** The community, with a way to push realtime frames to every connected app. */
export interface CommunityServer extends TestServer {
  /** Sends `frame` to every connected app, numbering it after the last one. */
  push(frame: Record<string, unknown>): void;
  /** Moves the member's read position, as reading on another device would. */
  markRead(channelId: number, lastReadId: number): void;
  /**
   * Drops every realtime connection, as a network failure would. The server never
   * resumes, so each app reconnects into a fresh stream and resyncs.
   */
  dropConnections(): void;
}

export interface CommunityOptions {
  readonly port?: number;
  /** Fixes the server key, and so the fingerprint shown on screen. */
  readonly seed?: Uint8Array;
  /** Takes files (ADR 0025); without it, the composer offers none, as before. */
  readonly attachments?: boolean;
  /** Takes recovery links (chat.md §12), with a usable one for Carla; without it, none. */
  readonly recoveryLinks?: boolean;
  /**
   * Lists members' devices and takes recovery phrases (chat.md §11, §14), has a server
   * password and takes requests (joining.md §4); without it, none of these.
   */
  readonly passwordAndDevices?: boolean;
}

/** Starts the community; the same port with another seed models a reinstalled server. */
export async function startCommunityServer(
  options: CommunityOptions = {},
): Promise<CommunityServer> {
  const json = (value: unknown) => (_url: URL, _request: unknown, response: ServerResponse) =>
    reply(response, 200, value);
  let readStates: { channelId: number; lastReadId?: number; mentions: number }[] = [
    ...COMMUNITY.readStates,
  ];
  const server: TestServer = await startTestServer({
    name: COMMUNITY.name,
    member: COMMUNITY.me,
    ...options,
    ...(options.recoveryLinks ? { features: ['recoveryLinks'] } : {}),
    ...(options.passwordAndDevices ? ACCESS_OFFERS : {}),
    routes: {
      ...(options.passwordAndDevices ? accessRoutes() : {}),
      ...adminRoutes(() => server.link('watchparty')),
      ...(options.recoveryLinks ? recoveryRoutes(() => server) : {}),
      ...(options.attachments
        ? { '/api/v1/server': json({ welcomeChannelId: 1, attachments: LIMITS }) }
        : {}),
      '/api/v1/me': json(COMMUNITY.me),
      '/api/v1/members': json(COMMUNITY.members),
      '/api/v1/channels': json(COMMUNITY.channels),
      '/api/v1/read-states': (_url, _request, response) => reply(response, 200, readStates),
    },
    match: (url, method) => matchChannelRoute(url, method) ?? matchAttachmentRoute(url, method),
  });
  const { upgraded, peers } = acceptRealtime(server);
  return {
    ...server,
    push: pushTo(peers),
    markRead: (channelId, lastReadId) => {
      readStates = readStates.map((read) =>
        read.channelId === channelId ? { ...read, lastReadId, mentions: 0 } : read,
      );
    },
    dropConnections: () => {
      for (const socket of upgraded) {
        socket.destroy();
      }
    },
    close: () => {
      // Upgraded sockets are no longer the HTTP server's to close.
      for (const socket of upgraded) {
        socket.destroy();
      }
      return server.close();
    },
  };
}

/** Sends frames to every connected app, numbering each after the last. */
function pushTo(peers: ReadonlySet<TestSocket>): CommunityServer['push'] {
  let seq = 0;
  return (frame) => {
    seq += 1;
    for (const peer of peers) {
      peer.send(JSON.stringify({ ...frame, seq }));
    }
  };
}

/** History pages and read marks: `/api/v1/channels/{id}/messages` and `.../read`. */
function matchChannelRoute(url: URL, method: string): Route | undefined {
  const [, id, action] = url.pathname.match(/^\/api\/v1\/channels\/(\d+)\/(messages|read)$/) ?? [];
  if (action === 'read' && method === 'PUT') {
    return (_url, _request, response) => replyEmpty(response);
  }
  if (action !== 'messages' || method !== 'GET') {
    return undefined;
  }
  return (_url, _request, response) => {
    const page = historyPage(Number(id), url.searchParams);
    if (page) {
      reply(response, 200, page);
    } else {
      reply(response, 404, { error: 'not_found', message: '' });
    }
  };
}

/**
 * Answers each realtime `hello` with `ready` and each `ping` with `pong`, or refuses the
 * upgrade with a proxy's 502 while the server is down; returns the open sockets and peers.
 */
function acceptRealtime(server: TestServer) {
  const upgraded = new Set<Duplex>();
  const peers = new Set<TestSocket>();
  server.http.on('upgrade', (request, socket) => {
    if (server.isDown()) {
      socket.end(`HTTP/1.1 502 Bad Gateway\r\ncontent-type: text/html\r\n\r\n${PROXY_DOWN_PAGE}`);
      return;
    }
    upgraded.add(socket);
    const peer = acceptWebSocket(request, socket, (text, client) => {
      const frame = JSON.parse(text) as { type?: string; nonce?: number };
      if (frame.type === 'ping') {
        client.send(JSON.stringify({ type: 'pong', nonce: frame.nonce }));
      } else if (frame.type === 'hello') {
        const cursor = { epoch: 'fixture', seq: 0 };
        const { me: member, online, presences } = COMMUNITY;
        const ready = { type: 'ready', member, online, presences, cursor, resumed: false };
        client.send(JSON.stringify(ready));
        peers.add(client);
      }
    });
    socket.on('close', () => {
      upgraded.delete(socket);
      peers.delete(peer);
    });
  });
  return { upgraded, peers };
}
