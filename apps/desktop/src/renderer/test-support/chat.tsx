// A connected server for chat component tests: a fake HTTP API with members, channels,
// read states and each channel's messages (answering `before`, `after` and `around` like
// the server), the fake socket, and ServerView rendered around them.

import type {
  Channel,
  MediaFeature,
  Member,
  Message,
  ReadState,
  ServerFrame,
  VoiceState,
} from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act } from '@testing-library/react';
import { vi } from 'vitest';
import { useServices } from '../app/services';
import { PreviewCache } from '../chat/attachments/previews';
import type { HttpRequest, HttpResponse } from '../connection/ports';
import { useI18n } from '../i18n/context';
import type { Locale } from '../i18n/translate';
import { GlobalShortcuts } from '../keyboard/GlobalShortcuts';
import { useBadge, useNotifications } from '../notifications/useNotifications';
import { ServerView } from '../shell/ServerView';
import { ServerConnections } from '../store/server-connections';
import type { Offered } from '../store/server-offers';
import { useVoiceFollowsServers } from '../voice/hooks';
import {
  ORIGIN,
  profileServices,
  renderWith,
  type TestServices,
  testServices,
  testUrls,
} from './render';
import type { FakeSocket } from './sockets';

const { avatar: _, ...ana } = build('Member', { id: 1, nickname: 'Ana', role: 'owner' });
/** The signed-in member of most tests: Ana, an owner, without a picture. */
export const ME: Member = ana;

export interface ChatFixture {
  /** The signed-in member, `ME` unless a test needs another role. */
  readonly me?: Member;
  readonly members?: Member[];
  readonly channels?: Channel[];
  readonly readStates?: ReadState[];
  /** Every message on the server, in any channel. */
  readonly messages?: Message[];
  readonly online?: number[];
  readonly locale?: Locale;
  /** The media features the server offers; none unless a test needs voice. */
  readonly media?: MediaFeature[];
  /** Whether the server takes recovery links (chat.md §12); not unless a test needs them. */
  readonly recoveryLinks?: boolean;
  /** The identity features and ways to join beyond recovery links that the server offers. */
  readonly offered?: Pick<Offered, 'devices' | 'recovery' | 'access'>;
  /** Who `ready` says is in voice. */
  readonly voice?: VoiceState[];
  /** Answers requests before the fixture does, from the first one on. */
  readonly answer?: Override;
}

export interface Request {
  /** The server asked, such as `https://amigos.example.com`. */
  readonly origin: string;
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: unknown;
}

export type Answer = { status: number; body?: unknown };

/** Answers a request first, unless it returns nothing; a promise holds the answer back. */
export type Override = (request: Request) => Answer | Promise<Answer> | undefined;

type Fixture = Required<
  Omit<
    ChatFixture,
    'locale' | 'online' | 'answer' | 'me' | 'media' | 'voice' | 'recoveryLinks' | 'offered'
  >
>;

/** Answers requests from `fixture`; `override` answers first when it returns something. */
export function fakeApi(fixture: Fixture, initial?: Override) {
  const requests: Request[] = [];
  let override = initial;
  const fetch = vi.fn((url: string, init: HttpRequest): Promise<HttpResponse> => {
    const parsed = new URL(url);
    const path = parsed.pathname.replace('/api/v1', '');
    const request = {
      origin: parsed.origin,
      method: init.method,
      path,
      query: parsed.searchParams,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    };
    requests.push(request);
    const answer = override?.(request) ?? route(fixture, request);
    return Promise.resolve(answer).then(respond);
  });
  return {
    fetch,
    requests,
    answer: (next: Override) => {
      override = next;
    },
  };
}

function respond({ status, body }: Answer): HttpResponse {
  return {
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(body === undefined ? '' : JSON.stringify(body)),
    // A `Blob` answer is binary, such as a picture.
    blob: () => Promise.resolve(body instanceof Blob ? body : new Blob([JSON.stringify(body)])),
  };
}

function route(fixture: Fixture, request: Request): Answer {
  const fixed: Record<string, unknown> = {
    '/members': fixture.members,
    '/channels': fixture.channels,
    '/read-states': fixture.readStates,
  };
  if (fixed[request.path] !== undefined) {
    return { status: 200, body: fixed[request.path] };
  }
  const match = request.path.match(/^\/channels\/(\d+)\/(messages|read)$/);
  if (match?.[2] === 'read') {
    return { status: 204 };
  }
  if (match && request.method === 'GET') {
    const channel = fixture.messages.filter((message) => message.channelId === Number(match[1]));
    return page(channel, request.query);
  }
  return { status: 404, body: { error: 'not_found', message: '' } };
}

function page(all: readonly Message[], query: URLSearchParams): Answer {
  const limit = Number(query.get('limit') ?? 50);
  const after = query.get('after');
  const around = query.get('around');
  if (after !== null) {
    return { status: 200, body: all.filter((m) => m.id > Number(after)).slice(0, limit) };
  }
  if (around !== null) {
    const index = all.findIndex((message) => message.id === Number(around));
    const start = Math.max(0, index - Math.ceil((limit - 1) / 2));
    return index === -1
      ? { status: 404, body: { error: 'not_found', message: '' } }
      : { status: 200, body: all.slice(start, start + limit) };
  }
  const before = Number(query.get('before') ?? Number.POSITIVE_INFINITY);
  return { status: 200, body: all.filter((message) => message.id < before).slice(-limit) };
}

/** What App adds around the views: notifications and the badge (Root adds the shortcuts). */
function AppHooks() {
  const { t } = useI18n();
  const services = useServices();
  useNotifications(services, t);
  useBadge(services);
  useVoiceFollowsServers(services);
  return null;
}

/**
 * Renders ServerView, with App's notification and voice hooks, connected to a fake server holding
 * `fixture`; the connection is the services' own, as in the app.
 */
export async function connectChat(fixture: ChatFixture = {}) {
  const base = testServices(fixture.locale ?? 'en');
  const api = fakeApi(withDefaults(fixture), fixture.answer);
  const ports = {
    fetch: api.fetch,
    openSocket: base.sockets.open,
    clock: base.clock,
    random: () => 0.5,
    signIn: base.bridge.servers.signIn,
    probe: base.bridge.servers.probe,
    network: base.network,
  };
  const connections = new ServerConnections(ports);
  const services = {
    ...base,
    connections,
    ...profileServices(connections, base.settings, base),
    previews: new PreviewCache(connections, testUrls()),
  };
  const server = { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 };
  const member = fixture.me ?? ME;
  const media = fixture.media ?? [];
  const recoveryLinks = fixture.recoveryLinks === true;
  const session = {
    ...fixture.offered,
    server,
    token: 't',
    expiresAt: 2 ** 40,
    member,
    media,
    recoveryLinks,
  };
  const connection = services.connections.add(session);
  const ui = (
    <>
      <AppHooks />
      <ServerView connection={connection} />
      <GlobalShortcuts platform="Linux x86_64" />
    </>
  );
  const view = renderWith(ui, fixture.locale, services);
  await settle();
  const socket = await accept(services.sockets.last, fixture);
  return { ...view, services, connection, socket, api, push: pusher(socket) };
}

/** Answers the client's latest ping, as partycast-server does (realtime.md §5). */
export function answerPing(socket: FakeSocket): void {
  const ping = socket.sent.findLast((frame) => frame.type === 'ping');
  if (ping?.type === 'ping') {
    socket.receive({ type: 'pong', nonce: ping.nonce });
  }
}

/** The server accepts `socket` and sends `ready`, as the fixture's member. */
export async function accept(socket: FakeSocket, fixture: ChatFixture): Promise<FakeSocket> {
  const ready: ServerFrame = {
    type: 'ready',
    member: fixture.me ?? ME,
    online: fixture.online ?? [1],
    cursor: { epoch: 'e', seq: 0 },
    resumed: false,
    ...(fixture.voice ? { voice: fixture.voice } : {}),
  };
  await act(async () => {
    socket.open();
    socket.receive(ready);
    answerPing(socket);
  });
  await settle();
  return socket;
}

/** Unless the fixture says otherwise, every channel is read up to its newest message. */
function withDefaults(fixture: ChatFixture): Fixture {
  const channels = fixture.channels ?? [
    build('Channel', { id: 1, name: 'general', kind: 'text', position: 0, lastMessageId: 99 }),
  ];
  const read = (channel: Channel): ReadState =>
    channel.lastMessageId === undefined
      ? { channelId: channel.id, mentions: 0 }
      : { channelId: channel.id, lastReadId: channel.lastMessageId, mentions: 0 };
  return {
    members: fixture.members ?? [ME, build('Member', { id: 2, nickname: 'Bruno', role: 'member' })],
    channels,
    readStates: fixture.readStates ?? channels.map(read),
    messages: fixture.messages ?? [],
  };
}

/** Sends frames as the server would, numbering each after the last. */
function pusher(socket: { receive(frame: Record<string, unknown>): void }) {
  let seq = 0;
  return async (frame: Record<string, unknown>) => {
    seq += 1;
    await act(async () => socket.receive({ ...frame, seq }));
  };
}

/** Lets pending fetches and the renders they cause finish. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => undefined);
  }
}

/** A message in channel 1 at a fixed day, `minute` minutes past noon UTC. */
export function chatMessage(id: number, overrides: Partial<Message> & { minute?: number } = {}) {
  const { minute = id, ...rest } = overrides;
  return {
    ...build('Message', {
      id,
      channelId: 1,
      authorId: 2,
      mentions: [],
      reactions: [],
      replyTo: undefined,
      editedAt: undefined,
      silent: undefined,
      attachments: undefined,
    }),
    content: `message ${id}`,
    createdAt: 1_768_478_400 + minute * 60,
    ...rest,
  } as Message;
}

/**
 * Gives every element a tall scrolled content, so tests can scroll the list (jsdom lays
 * nothing out: every element is otherwise 0 pixels high and never scrolls).
 */
export function fakeScrollGeometry(
  height = 10_000,
  size: { viewport: number } = { viewport: 500 },
): () => void {
  const viewport = () => size.viewport;
  const positions = new WeakMap<Element, number>();
  const descriptors = {
    scrollHeight: { configurable: true, get: () => height },
    clientHeight: { configurable: true, get: viewport },
    scrollTop: {
      configurable: true,
      get(this: Element) {
        return positions.get(this) ?? 0;
      },
      set(this: Element, value: number) {
        positions.set(this, Math.max(0, Math.min(value, height - viewport())));
      },
    },
  };
  Object.defineProperties(HTMLElement.prototype, descriptors);
  // Removes only this geometry: a test that timed out runs on, and its late restore must
  // not take away the geometry of the test after it.
  return () => {
    for (const [name, descriptor] of Object.entries(descriptors)) {
      if (Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)?.get === descriptor.get) {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
      }
    }
  };
}

/** Scrolls the message list to `scrollTop`, as the reader would. */
export function scrollList(scrollTop: number): void {
  const list = document.querySelector<HTMLElement>('.chat__scroller');
  if (list) {
    list.scrollTop = scrollTop;
    act(() => {
      list.dispatchEvent(new Event('scroll'));
    });
  }
}

/** Joins a second server at `origin` as `me`, served by the same fake API, and connects it. */
export async function connectAnother(services: TestServices, origin: string, me: Member) {
  const server = { origin, fingerprint: 'pc1-y', name: 'Outro', addedAt: 0 };
  const connection = services.connections.add({
    server,
    token: 't2',
    expiresAt: 2 ** 40,
    member: me,
    media: [],
  });
  await settle();
  await accept(services.sockets.last, { me });
  return connection;
}
