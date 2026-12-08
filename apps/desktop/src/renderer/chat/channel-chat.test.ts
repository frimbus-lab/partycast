// One channel's chat, driven without React: a real connection over fake ports, whose HTTP
// answers the test gives one at a time, so it decides what arrives while a request is out.

import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { describe, expect, it, vi } from 'vitest';

import type { HttpResponse } from '../connection/ports';
import { ServerConnection } from '../store/server-connection';
import { hello, ok, SERVER, setup, tick } from '../test-support/connection';
import { CONFIRM_GRACE_MS } from './actions/pending-changes';
import { PAGE_SIZE } from './api';
import { ChannelChat } from './channel-chat';
import { DeletedMessages } from './deleted';
import { DraftStore } from './drafts';
import { OutboxRegistry } from './outboxes';
import { RecentReaction } from './reactions/recent';

const PAGES = '/channels/1/messages';
const { origin } = SERVER;
const ME = 1;

/**
 * A message in channel 1 from another member, with nothing optional that the chat would act
 * on (a reply, files, reactions) unless `fields` say so, and a time the client accepts.
 */
const message = (id: number, fields: Partial<Message> = {}) =>
  ({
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
    createdAt: 1_768_478_400 + id * 60,
    ...fields,
  }) as Message;

const range = (first: number, count: number) =>
  Array.from({ length: count }, (_, n) => message(first + n));

const refused = (status: number, error: string): HttpResponse => ({
  status,
  headers: { get: () => null },
  text: () => Promise.resolve(JSON.stringify({ error, message: '' })),
});

/** The server's snapshot: channel 1, whose newest message is `newest`, read up to `lastReadId`. */
function snapshot(answer: ReturnType<typeof setup>['answer'], newest: number, lastReadId: number) {
  answer('/members', ok([build('Member', { id: ME }), build('Member', { id: 2 })]));
  const channel = { id: 1, kind: 'text', position: 0, lastMessageId: newest } as const;
  answer('/channels', ok([build('Channel', channel)]));
  answer('/read-states', ok([build('ReadState', { channelId: 1, lastReadId })]));
}

/** A connected, synced server and the chat of its channel 1, not started yet. */
async function channel({ newest = 60, lastReadId = 60 } = {}) {
  const server = setup();
  const { ports, sockets, answer, clock, fetch } = server;
  const connection = new ServerConnection(SERVER, ports, { token: 't', expiresAt: 2 ** 40 });
  connection.start();
  await tick();
  const socket = sockets.last;
  socket.open();
  socket.receive(hello());
  const ping = socket.sent.findLast((frame) => frame.type === 'ping');
  socket.receive({ type: 'pong', nonce: ping?.type === 'ping' ? ping.nonce : 0 });
  await tick();
  snapshot(answer, newest, lastReadId);
  await tick();
  const reader = {
    following: { current: true },
    place: { current: undefined as number | undefined },
    opened: vi.fn<(unread: boolean) => void>(),
  };
  const stores = {
    clock,
    outboxes: new OutboxRegistry(clock),
    drafts: new DraftStore(),
    deletedMessages: new DeletedMessages(),
    recentReaction: new RecentReaction(),
  };
  const chat = new ChannelChat({ connection, channelId: 1, reader, ...stores });
  let seq = 0;
  return {
    ...stores,
    connection,
    socket,
    reader,
    chat,
    ids: () => chat.getSnapshot().timeline.messages.map(({ id }) => id),
    /** The queries of the page requests made so far, oldest first. */
    asked: () =>
      fetch.mock.calls
        .map(([url]) => new URL(url))
        .filter((url) => url.pathname.endsWith(PAGES))
        .map((url) => url.search),
    /** Answers the oldest request for `path` still out. */
    answer: async (path: string, response: HttpResponse) => {
      await tick();
      answer(path, response);
      await tick();
    },
    /** A realtime event, numbered after the last. */
    push: (frame: Record<string, unknown>) => {
      seq += 1;
      socket.receive({ ...frame, seq });
    },
    /** The stream starts over: the server answers a snapshot again. */
    resync: async (read: { newest: number; lastReadId: number }) => {
      socket.receive(hello());
      await tick();
      snapshot(answer, read.newest, read.lastReadId);
      await tick();
    },
  };
}

/** A started chat whose first page, the newest, holds `messages`. */
async function opened(messages: Message[], options?: Parameters<typeof channel>[0]) {
  const world = await channel(options);
  const stop = world.chat.start();
  await world.answer(PAGES, ok(messages));
  return { ...world, stop };
}

describe('opening', () => {
  it('opens at the newest page when everything is read', async () => {
    const { chat, reader, asked, answer, ids } = await channel();
    chat.start();
    expect(chat.getSnapshot()).toMatchObject({ load: { kind: 'loading' }, busy: true });
    expect(reader.opened.mock.calls).toEqual([[false]]);
    await answer(PAGES, ok([message(59), message(60)]));
    expect(asked()).toEqual(['?limit=50']);
    expect(ids()).toEqual([59, 60]);
    expect(chat.getSnapshot()).toMatchObject({ load: { kind: 'ready' }, busy: false, missed: 0 });
  });

  it('opens after the read position when something is unread', async () => {
    const { chat, reader, asked, answer, ids } = await channel({ lastReadId: 57 });
    chat.start();
    expect(chat.getSnapshot().unreadAfter).toBe(57);
    await answer(PAGES, ok([message(58), message(60)]));
    expect(asked()).toEqual(['?limit=50&after=57']);
    expect(chat.getSnapshot().timeline).toMatchObject({ after: 57, hasOlder: true });
    expect(ids()).toEqual([58, 60]);
    expect(reader.opened.mock.calls).toEqual([[true]]);
  });

  it('opens at the present when the unread messages were deleted meanwhile', async () => {
    const { chat, reader, asked, answer, ids } = await channel({ lastReadId: 57 });
    chat.start();
    await answer(PAGES, ok([]));
    expect(chat.getSnapshot().load.kind).toBe('loading');
    await answer(PAGES, ok([message(56), message(57)]));
    expect(asked()).toEqual(['?limit=50&after=57', '?limit=50']);
    expect(ids()).toEqual([56, 57]);
    expect(reader.opened.mock.calls).toEqual([[true], [false]]);
  });

  it('says why a page did not load, and opens again on reload', async () => {
    const { chat, answer, ids } = await channel();
    chat.start();
    await answer(PAGES, refused(403, 'forbidden'));
    expect(chat.getSnapshot()).toMatchObject({
      load: { kind: 'failed', failure: { reason: 'forbidden' } },
      busy: false,
    });
    chat.reload();
    expect(chat.getSnapshot().load.kind).toBe('loading');
    await answer(PAGES, ok([message(60)]));
    expect(ids()).toEqual([60]);
    expect(chat.getSnapshot().load.kind).toBe('ready');
  });
});

describe('the snapshot', () => {
  it('is the same object until something changes, and changes once for a frame', async () => {
    const { chat, push } = await opened([message(5, { authorId: ME })]);
    const changed = vi.fn();
    chat.subscribe(changed);
    const before = chat.getSnapshot();
    push({ type: 'typing', channelId: 1, memberId: 2 });
    push({ type: 'messageCreated', message: { ...message(6), channelId: 2 } });
    push({ type: 'messageUpdated', message: message(4) });
    expect(chat.getSnapshot()).toBe(before);
    expect(changed).not.toHaveBeenCalled();
    // One frame that changes the timeline, the overlay and what replies point to.
    chat.remove(message(5, { authorId: ME }));
    changed.mockClear();
    push({ type: 'messageDeleted', channelId: 1, messageId: 5 });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(chat.getSnapshot()).toMatchObject({ timeline: { messages: [] }, overlay: [] });
    expect(chat.getSnapshot().references.get(5)).toEqual({ kind: 'deleted' });
  });
});

describe('live events', () => {
  it('keeps what arrives while a page is out, on top of the page', async () => {
    const { chat, push, answer, ids } = await channel();
    chat.start();
    push({ type: 'messageCreated', message: message(61) });
    push({ type: 'messageUpdated', message: message(60, { content: 'edited' }) });
    push({ type: 'messageDeleted', channelId: 1, messageId: 59 });
    await answer(PAGES, ok([message(59), message(60)]));
    expect(ids()).toEqual([60, 61]);
    expect(chat.getSnapshot().timeline.messages[0]?.content).toBe('edited');
  });

  it('counts what the reader misses away from the bottom, but not their own messages', async () => {
    const { chat, reader, push, ids } = await opened([message(60)]);
    push({ type: 'messageCreated', message: message(61) });
    expect(chat.getSnapshot().missed).toBe(0);
    reader.following.current = false;
    push({ type: 'messageCreated', message: message(62) });
    push({ type: 'messageCreated', message: message(63, { authorId: ME }) });
    expect(chat.getSnapshot().missed).toBe(1);
    expect(ids()).toEqual([60, 61, 62, 63]);
    chat.clearMissed();
    expect(chat.getSnapshot().missed).toBe(0);
  });

  it('takes a removed member’s reactions away', async () => {
    const reactions = [{ emoji: '👍', memberIds: [2, ME] }];
    const { chat, push } = await opened([message(60, { reactions })]);
    push({ type: 'memberRemoved', memberId: 2 });
    expect(chat.getSnapshot().timeline.messages[0]?.reactions).toEqual([
      { emoji: '👍', memberIds: [ME] },
    ]);
  });

  it('leaves a placeholder for a deleted message that was loaded, and flags a reply to it', async () => {
    const { chat, push, drafts, deletedMessages, ids } = await opened([message(59), message(60)]);
    const reply = { messageId: 60, authorId: 2, ping: true };
    drafts.save(origin, 1, { text: 'well', mentions: [], reply });
    push({ type: 'messageDeleted', channelId: 1, messageId: 60 });
    push({ type: 'messageDeleted', channelId: 1, messageId: 12 });
    expect(ids()).toEqual([59]);
    expect(deletedMessages.get(origin, 1).map(({ id }) => id)).toEqual([60]);
    expect(drafts.get(origin, 1).reply).toEqual({ ...reply, deleted: true });
    expect(chat.getSnapshot().references.get(12)).toEqual({ kind: 'deleted' });
  });

  it('tells its listeners of each event of the channel before it is applied', async () => {
    const { chat, push, ids } = await opened([message(60)]);
    const heard: [string, number[]][] = [];
    const stop = chat.onEvent((event) => heard.push([event.kind, ids()]));
    push({ type: 'messageCreated', message: message(61) });
    push({ type: 'messageCreated', message: { ...message(62), channelId: 2 } });
    stop();
    push({ type: 'messageDeleted', channelId: 1, messageId: 61 });
    expect(heard).toEqual([['created', [60]]]);
  });
});

describe('pages', () => {
  it('ignores the answer to a request that a jump superseded', async () => {
    const { chat, answer, ids, asked } = await channel();
    chat.start();
    const shown = vi.fn();
    chat.jumpTo(30, shown);
    await answer(PAGES, ok([message(59), message(60)]));
    expect(ids()).toEqual([]);
    expect(chat.getSnapshot()).toMatchObject({ load: { kind: 'loading' }, busy: true });
    expect(shown).not.toHaveBeenCalled();
    await answer(PAGES, ok(range(5, PAGE_SIZE)));
    expect(asked()).toEqual(['?limit=50', '?limit=50&around=30']);
    expect(ids()).toEqual(range(5, PAGE_SIZE).map(({ id }) => id));
    // A full page that stops before the channel's newest message is away from the live end.
    expect(chat.getSnapshot().timeline).toMatchObject({ hasOlder: true, hasNewer: true });
    expect(chat.getSnapshot().busy).toBe(false);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('tells the view as a jump shows its page, before the listeners hear of it', async () => {
    const { chat, answer, asked } = await opened([message(59), message(60)]);
    const order: string[] = [];
    chat.subscribe(() => order.push(`changed, busy: ${chat.getSnapshot().busy}`));
    chat.jumpTo(60, () => order.push('loaded already'));
    expect(order).toEqual(['loaded already']);
    chat.jumpTo(20, () => order.push('shown'));
    await answer(PAGES, ok([message(19), message(20)]));
    expect(order).toEqual([
      'loaded already',
      'changed, busy: true',
      'shown',
      'changed, busy: true',
      'changed, busy: false',
    ]);
    expect(asked().at(-1)).toBe('?limit=50&around=20');
  });

  it('tells nothing of a jump to a message that is gone', async () => {
    const { chat, answer, ids } = await opened([message(60)]);
    const shown = vi.fn();
    chat.jumpTo(20, shown);
    await answer(PAGES, refused(404, 'not_found'));
    expect(shown).not.toHaveBeenCalled();
    expect(ids()).toEqual([60]);
    expect(chat.getSnapshot().load).toMatchObject({ kind: 'failed' });
  });

  it('jumps to the first unread message, or to the present when none is left', async () => {
    const { chat, answer, asked, ids } = await opened([message(60)]);
    const landed = vi.fn();
    chat.jumpAfter(40, landed);
    await answer(PAGES, ok([message(41), message(42)]));
    expect(landed).toHaveBeenCalledTimes(1);
    expect(chat.getSnapshot().timeline.after).toBe(40);
    chat.jumpAfter(60, landed);
    await answer(PAGES, ok([]));
    expect(landed).toHaveBeenCalledTimes(1);
    await answer(PAGES, ok([message(60)]));
    expect(landed).toHaveBeenCalledTimes(2);
    expect(asked().slice(1)).toEqual(['?limit=50&after=40', '?limit=50&after=60', '?limit=50']);
    expect(ids()).toEqual([60]);
  });

  it('tells a jump to the first unread message that failed, once', async () => {
    const { chat, answer } = await opened([message(60)]);
    const landed = vi.fn();
    chat.jumpAfter(40, landed);
    await answer(PAGES, refused(500, 'internal'));
    expect(landed).toHaveBeenCalledTimes(1);
  });

  it('returns to the present only when away from it', async () => {
    const { chat, answer, asked, ids } = await opened(range(11, PAGE_SIZE));
    chat.jumpToPresent();
    await tick();
    expect(asked()).toHaveLength(1);
    chat.jumpTo(5, () => undefined);
    await answer(PAGES, ok(range(1, PAGE_SIZE)));
    expect(chat.getSnapshot().timeline.hasNewer).toBe(true);
    chat.jumpToPresent();
    await answer(PAGES, ok(range(11, PAGE_SIZE)));
    expect(asked().at(-1)).toBe('?limit=50');
    expect(ids().at(-1)).toBe(60);
    expect(chat.getSnapshot().timeline.hasNewer).toBe(false);
  });

  it('loads older pages one at a time, and the next as soon as one shows', async () => {
    const { chat, answer, asked, ids } = await opened(range(111, PAGE_SIZE), { newest: 160 });
    chat.loadOlder();
    chat.loadOlder();
    chat.loadNewer();
    // As the list does when a render leaves it near the top.
    chat.subscribe(() => chat.loadOlder());
    await answer(PAGES, ok(range(61, PAGE_SIZE)));
    expect(ids()).toHaveLength(2 * PAGE_SIZE);
    await answer(PAGES, ok(range(51, 10)));
    expect(asked().slice(1)).toEqual(['?limit=50&before=111', '?limit=50&before=61']);
    expect(ids()[0]).toBe(51);
    expect(chat.getSnapshot().timeline.hasOlder).toBe(false);
  });

  it('loads newer pages after a jump back in the history', async () => {
    const { chat, answer, asked, ids } = await opened(range(111, PAGE_SIZE), { newest: 160 });
    chat.jumpTo(30, () => undefined);
    await answer(PAGES, ok(range(5, PAGE_SIZE)));
    chat.loadNewer();
    await answer(PAGES, ok(range(55, 3)));
    expect(asked().at(-1)).toBe('?limit=50&after=54');
    expect(ids().at(-1)).toBe(57);
    expect(chat.getSnapshot().timeline.hasNewer).toBe(false);
  });
});

describe('a resync', () => {
  it('refetches the newest page while following, and moves the divider', async () => {
    const { chat, resync, answer, asked, ids } = await opened([message(60)]);
    await resync({ newest: 70, lastReadId: 64 });
    expect(chat.getSnapshot().unreadAfter).toBe(64);
    await answer(PAGES, ok([message(69), message(70)]));
    expect(asked().at(-1)).toBe('?limit=50');
    expect(ids()).toEqual([69, 70]);
  });

  it('refetches around the reader’s place while browsing', async () => {
    const { chat, reader, resync, answer, asked, ids } = await opened([message(59), message(60)]);
    reader.following.current = false;
    reader.place.current = 59;
    await resync({ newest: 70, lastReadId: 60 });
    await answer(PAGES, ok([message(58), message(59)]));
    expect(asked().at(-1)).toBe('?limit=50&around=59');
    expect(ids()).toEqual([58, 59]);
    expect(chat.getSnapshot().load.kind).toBe('ready');
  });

  it('starts at the present when the message at the reader’s place is gone', async () => {
    const { reader, resync, answer, asked, ids } = await opened([message(59), message(60)]);
    reader.following.current = false;
    reader.place.current = 59;
    await resync({ newest: 70, lastReadId: 60 });
    await answer(PAGES, refused(404, 'not_found'));
    await answer(PAGES, ok([message(70)]));
    expect(asked().slice(-2)).toEqual(['?limit=50&around=59', '?limit=50']);
    expect(ids()).toEqual([70]);
  });
});

describe('what replies point to', () => {
  const reply = message(60, { replyTo: 7 });

  it('fetches a message that is not loaded once, and follows its edits and deletion', async () => {
    const { chat, push, answer, asked } = await opened([message(59, { replyTo: 60 }), reply]);
    const known = () => chat.getSnapshot().references.get(7);
    expect(known()).toBeUndefined();
    await answer(PAGES, ok([message(7, { content: 'first' })]));
    expect(known()).toMatchObject({ kind: 'message', message: { content: 'first' } });
    push({ type: 'messageCreated', message: message(61, { replyTo: 7 }) });
    push({ type: 'messageUpdated', message: message(7, { content: 'second' }) });
    expect(known()).toMatchObject({ kind: 'message', message: { content: 'second' } });
    push({ type: 'messageDeleted', channelId: 1, messageId: 7 });
    expect(known()).toEqual({ kind: 'deleted' });
    await tick();
    // Only the one that is not loaded was asked for, once.
    expect(asked()).toEqual(['?limit=50', '?around=7&limit=1']);
  });

  it('remembers a message that is gone as deleted, and any other failure as unavailable', async () => {
    const { chat, answer } = await opened([reply, message(61, { replyTo: 8 })]);
    await answer(PAGES, refused(404, 'not_found'));
    await answer(PAGES, refused(500, 'internal'));
    const { references } = chat.getSnapshot();
    expect([references.get(7), references.get(8)]).toEqual([
      { kind: 'deleted' },
      { kind: 'unavailable' },
    ]);
  });

  it('forgets them after a resync, and asks again when the history is back', async () => {
    const { chat, resync, answer, asked } = await opened([reply]);
    await answer(PAGES, ok([message(7)]));
    await resync({ newest: 60, lastReadId: 60 });
    expect(chat.getSnapshot().references.size).toBe(0);
    await answer(PAGES, ok([reply]));
    await answer(PAGES, ok([message(7)]));
    expect(asked().slice(-2)).toEqual(['?limit=50', '?around=7&limit=1']);
    expect(chat.getSnapshot().references.get(7)?.kind).toBe('message');
  });
});

describe('changes to messages', () => {
  const own = message(60, { authorId: ME, content: 'before' });
  const edited = { ...own, content: 'after' };

  it('shows an edit at once, and lets it go when an event shows it applied', async () => {
    const { chat, push, answer } = await opened([own]);
    chat.edit(own, 'after');
    expect(chat.getSnapshot().overlay).toMatchObject([
      { messageId: 60, change: { kind: 'edit', content: 'after' }, confirmed: false },
    ]);
    await answer('/messages/60', ok(edited));
    expect(chat.getSnapshot().overlay).toMatchObject([{ confirmed: true }]);
    push({ type: 'messageUpdated', message: edited });
    expect(chat.getSnapshot().overlay).toEqual([]);
    expect(chat.getSnapshot().timeline.messages[0]?.content).toBe('after');
  });

  it('lets an accepted change go after the grace period, but keeps a deletion', async () => {
    const { chat, clock, answer } = await opened([own, message(61, { authorId: ME })]);
    chat.edit(own, 'after');
    chat.remove(message(61, { authorId: ME }));
    await answer('/messages/60', ok(edited));
    await answer('/messages/61', ok(null));
    clock.advance(CONFIRM_GRACE_MS);
    expect(chat.getSnapshot().overlay).toMatchObject([
      { messageId: 61, change: { kind: 'delete' }, confirmed: true },
    ]);
  });

  it('drops a refused change and says why, until the notice is dismissed', async () => {
    const { chat, answer } = await opened([own]);
    chat.remove(own);
    await answer('/messages/60', refused(403, 'forbidden'));
    expect(chat.getSnapshot()).toMatchObject({
      overlay: [],
      notice: { action: 'delete', failure: { reason: 'forbidden' } },
    });
    chat.dismissNotice();
    expect(chat.getSnapshot().notice).toBeUndefined();
  });

  it('adds or removes the member’s reaction, and remembers an emoji once it is accepted', async () => {
    const liked = message(60, { reactions: [{ emoji: '🎉', memberIds: [ME] }] });
    const { chat, answer, recentReaction } = await opened([liked]);
    const path = (emoji: string) => `/messages/60/reactions/${encodeURIComponent(emoji)}`;
    chat.react(liked, '👍');
    chat.react(liked, '🎉');
    expect(chat.getSnapshot().overlay.map(({ change }) => change)).toEqual([
      { kind: 'react', emoji: '👍', add: true },
      { kind: 'react', emoji: '🎉', add: false },
    ]);
    expect(recentReaction.get()).not.toBe('👍');
    await answer(path('👍'), ok(null));
    await answer(path('🎉'), ok(null));
    expect(recentReaction.get()).toBe('👍');
  });
});

describe('a message the member sent', () => {
  it('joins the timeline as soon as the server has created it', async () => {
    const { connection, outboxes, answer, ids } = await opened([message(60)]);
    expect(connection.canSend()).toBe(true);
    outboxes.for(connection).send(1, { content: 'hello' });
    outboxes.for(connection).send(2, { content: 'elsewhere' });
    await answer(PAGES, ok(message(61, { authorId: ME, content: 'hello' })));
    await answer('/channels/2/messages', ok({ ...message(62, { authorId: ME }), channelId: 2 }));
    expect(ids()).toEqual([60, 61]);
  });
});

describe('stopping', () => {
  it('hears nothing and changes nothing once stopped, whatever arrives', async () => {
    const own = message(60, { authorId: ME });
    const { chat, clock, reader, connection, outboxes, push, answer, stop } = await opened([own]);
    chat.edit(own, 'after');
    chat.reload();
    const changed = vi.fn();
    chat.subscribe(changed);
    const before = chat.getSnapshot();
    const told = reader.opened.mock.calls.length;
    stop();
    push({ type: 'messageCreated', message: message(61) });
    await answer(PAGES, ok([message(59), own]));
    await answer('/messages/60', ok({ ...own, content: 'after' }));
    outboxes.for(connection).send(1, { content: 'late' });
    await answer(PAGES, ok(message(62, { authorId: ME, content: 'late' })));
    expect(chat.getSnapshot()).toBe(before);
    expect(changed).not.toHaveBeenCalled();
    expect(reader.opened).toHaveBeenCalledTimes(told);
    expect(clock.pending()).not.toContain(CONFIRM_GRACE_MS);
  });

  it('clears the grace period of an accepted change when it stops', async () => {
    const own = message(60, { authorId: ME });
    const { chat, clock, answer, stop } = await opened([own]);
    chat.edit(own, 'after');
    await answer('/messages/60', ok({ ...own, content: 'after' }));
    expect(clock.pending()).toContain(CONFIRM_GRACE_MS);
    stop();
    expect(clock.pending()).not.toContain(CONFIRM_GRACE_MS);
  });

  it('starts again after a stop, as StrictMode makes it, and shows only the second answer', async () => {
    const { chat, reader, push, answer, ids } = await channel();
    chat.start()();
    chat.start();
    await answer(PAGES, ok([message(1)]));
    expect(ids()).toEqual([]);
    expect(chat.getSnapshot()).toMatchObject({ load: { kind: 'loading' }, busy: true });
    await answer(PAGES, ok([message(60)]));
    expect(ids()).toEqual([60]);
    expect(chat.getSnapshot()).toMatchObject({ load: { kind: 'ready' }, busy: false });
    // Heard once: nothing of the first start is left subscribed.
    reader.following.current = false;
    push({ type: 'messageCreated', message: message(61) });
    expect(chat.getSnapshot().missed).toBe(1);
  });
});
