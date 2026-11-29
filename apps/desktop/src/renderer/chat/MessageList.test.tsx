import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  type Answer,
  chatMessage,
  connectChat,
  fakeScrollGeometry,
  scrollList,
  settle,
} from '../test-support/chat';
import { ORIGIN } from '../test-support/render';
import { PAGE_SIZE } from './api';
import { HIGHLIGHT_MS } from './useChat';

const general = (lastMessageId?: number) =>
  build('Channel', { id: 1, name: 'general', kind: 'text', position: 0, lastMessageId });
const list = () => screen.getByRole('region', { name: 'Messages in #general' });
const texts = () =>
  [...(screen.queryByRole('region')?.querySelectorAll('.message .md') ?? [])].map(
    (node) => node.textContent ?? '',
  );

describe('the message list', () => {
  it('is a busy feed while any page loads, the older ones included', async () => {
    const restore = fakeScrollGeometry();
    try {
      const messages = Array.from({ length: PAGE_SIZE + 10 }, (_, n) => chatMessage(n + 1));
      let release: (answer: Answer) => void = () => undefined;
      const { api } = await connectChat({ messages, channels: [general(PAGE_SIZE + 10)] });
      const feed = screen.getByRole('feed', { name: 'Messages in #general' });
      expect(feed.getAttribute('aria-busy')).toBe('false');
      api.answer((request) =>
        request.query.has('before')
          ? new Promise<Answer>((resolve) => {
              release = resolve;
            })
          : undefined,
      );
      scrollList(0);
      await settle();
      expect(feed.getAttribute('aria-busy')).toBe('true');
      await act(async () => release({ status: 200, body: messages.slice(0, 10) }));
      await settle();
      expect(feed.getAttribute('aria-busy')).toBe('false');
    } finally {
      restore();
    }
  });

  it('loads the newest page and groups it, with day and unread dividers', async () => {
    const messages = [
      chatMessage(1, { authorId: 2, minute: 0 }),
      chatMessage(2, { authorId: 2, minute: 1 }),
      chatMessage(3, { authorId: 1, minute: 2, content: '**bold**' }),
      chatMessage(4, { authorId: 2, minute: 3 }),
    ];
    await connectChat({
      messages,
      channels: [general(4)],
      readStates: [{ channelId: 1, lastReadId: 3, mentions: 0 }],
    });
    expect(texts()).toEqual(['message 1', 'message 2', 'bold', 'message 4']);
    const rows = [...list().querySelectorAll('li')].map((row) => row.className);
    expect(rows).toEqual([
      'chat__notice chat__notice--start',
      'divider',
      'message message--head',
      'message',
      'message message--head',
      'divider divider--unread',
      'message message--head',
    ]);
    const authors = [...list().querySelectorAll('.message__author')].map(
      (node) => node.textContent,
    );
    expect(authors).toEqual(['Bruno', 'Ana', 'Bruno']);
    expect(within(list()).getByText('This is the start of #general.')).toBeDefined();
  });

  it('shows the history when the only unread message was deleted before opening', async () => {
    // The read state says 9 is newest, but 9 is gone: the page after 3 comes back empty.
    const { api } = await connectChat({
      messages: [chatMessage(1), chatMessage(3)],
      channels: [general(9)],
      readStates: [{ channelId: 1, lastReadId: 3, mentions: 1 }],
    });
    const pages = api.requests.filter((request) => request.path === '/channels/1/messages');
    expect(pages.map((request) => request.query.get('after'))).toEqual(['3', null]);
    expect(texts()).toEqual(['message 1', 'message 3']);
    expect(screen.queryByText('Welcome to #general')).toBeNull();
  });

  it('welcomes the reader to an empty channel', async () => {
    await connectChat({ messages: [], channels: [general()] });
    expect(screen.getByText('Welcome to #general')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Messages in #general' })).toBeNull();
  });

  it('loads older pages near the top, until the start of the channel', async () => {
    const messages = Array.from({ length: PAGE_SIZE + 3 }, (_, n) => chatMessage(n + 1));
    const { api } = await connectChat({ messages, channels: [general(PAGE_SIZE + 3)] });
    // jsdom has no layout, so the list is always "near the top" and loads at once.
    const pages = api.requests.filter((request) => request.path === '/channels/1/messages');
    expect(pages.map((request) => request.query.get('before'))).toEqual([null, '4']);
    expect(texts()).toHaveLength(PAGE_SIZE + 3);
    expect(within(list()).getByText('This is the start of #general.')).toBeDefined();
  });

  it('follows created, updated and deleted messages for its channel only', async () => {
    const { push } = await connectChat({
      messages: [chatMessage(1), chatMessage(2, { content: 'gone soon' })],
    });
    await push({ type: 'messageCreated', message: chatMessage(3, { content: 'new one' }) });
    await push({ type: 'messageCreated', message: { ...chatMessage(4), channelId: 2 } });
    await push({ type: 'messageCreated', message: { id: 'broken' } });
    await push({
      type: 'messageUpdated',
      message: chatMessage(1, { content: 'changed', editedAt: 1_768_478_500 }),
    });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 2 });
    expect(texts()).toEqual(['changed', 'new one']);
    expect(within(list()).getByText('(edited)')).toBeDefined();
    const rows = [...list().querySelectorAll('[data-key^="message-"], [data-key^="deleted-"]')];
    expect(rows.map((row) => row.getAttribute('data-key'))).toEqual([
      'message-1',
      'deleted-2',
      'message-3',
    ]);
    expect(rows[1]?.textContent).toBe('Message deleted');
  });

  it('shows remembered deletions in a reopened channel only once its history loads', async () => {
    const clips = build('Channel', { id: 2, name: 'clips', kind: 'text', position: 1 });
    const messages = [chatMessage(1), chatMessage(2), chatMessage(3)];
    const { api, push } = await connectChat({ messages, channels: [general(3), clips] });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 2 });
    fireEvent.click(screen.getByRole('button', { name: /^clips/ }));
    await settle();
    const answers: ((answer: Answer) => void)[] = [];
    api.answer((request) =>
      request.path === '/channels/1/messages'
        ? new Promise<Answer>((resolve) => answers.push(resolve))
        : undefined,
    );
    fireEvent.click(screen.getByRole('button', { name: /^general/ }));
    await settle();
    expect(screen.getByText('Loading messages…')).toBeDefined();
    expect(screen.queryByText('Message deleted')).toBeNull();
    await act(async () => answers.shift()?.({ status: 500, body: { error: 'internal' } }));
    await settle();
    expect(within(list()).getByRole('button', { name: 'Try again' })).toBeDefined();
    expect(screen.queryByText('Message deleted')).toBeNull();
    fireEvent.click(within(list()).getByRole('button', { name: 'Try again' }));
    await settle();
    await act(async () => answers.shift()?.({ status: 200, body: [messages[0], messages[2]] }));
    await settle();
    expect(within(list()).getByText('Message deleted')).toBeDefined();
  });

  it('forgets a channel’s deleted messages once it is deleted, and a server’s once it is left', async () => {
    const { push, services } = await connectChat({ messages: [chatMessage(1)] });
    const store = services.deletedMessages;
    const stop = store.follow(services.connections);
    await push({ type: 'messageDeleted', channelId: 1, messageId: 1 });
    store.add(ORIGIN, 2, { id: 7, createdAt: 70 });
    await push({ type: 'channelDeleted', channelId: 1 });
    expect(store.get(ORIGIN, 1)).toEqual([]);
    expect(store.get(ORIGIN, 2)).toHaveLength(1);
    act(() => services.connections.sync([]));
    expect(store.get(ORIGIN, 2)).toEqual([]);
    stop();
  });

  it('keeps the place of a channel’s only message once it is deleted', async () => {
    const { push } = await connectChat({ messages: [chatMessage(1)], channels: [general(1)] });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 1 });
    expect(within(list()).getByText('Message deleted')).toBeDefined();
    expect(screen.queryByText('Welcome to #general')).toBeNull();
  });

  it('keeps a deleted message’s place, remembered by channel, and says so in replies to it', async () => {
    const messages = [chatMessage(1), chatMessage(2, { replyTo: 1 }), chatMessage(3)];
    const { push, services } = await connectChat({ messages, channels: [general(3)] });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 1 });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 9 });
    expect(within(list()).getAllByText('Message deleted')).toHaveLength(1);
    expect(within(list()).getByText('Original message deleted')).toBeDefined();
    expect(services.deletedMessages.get(ORIGIN, 1)).toEqual([
      { id: 1, createdAt: messages[0]?.createdAt },
    ]);
  });

  it('refetches the newest page when the stream starts over', async () => {
    const { api, socket } = await connectChat({ messages: [chatMessage(1)] });
    const before = api.requests.length;
    await act(async () => {
      socket.receive({
        type: 'ready',
        member: build('Member', { id: 1 }),
        online: [],
        cursor: { epoch: 'f', seq: 0 },
        resumed: false,
      });
    });
    await settle();
    const later = api.requests.slice(before).map((request) => request.path);
    expect(later).toContain('/channels/1/messages');
  });

  it('says when history fails to load, and retries', async () => {
    const other = build('Channel', {
      id: 2,
      name: 'clips',
      kind: 'text',
      position: 1,
      lastMessageId: 9,
    });
    const { api } = await connectChat({
      channels: [general(1), other],
      messages: [chatMessage(1), { ...chatMessage(9), channelId: 2 }],
    });
    let failing = true;
    api.answer((request) =>
      failing && request.path === '/channels/2/messages'
        ? { status: 500, body: { error: 'internal', message: '' } }
        : undefined,
    );
    fireEvent.click(screen.getByRole('button', { name: /^clips/ }));
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch(
      /^Messages could not be loaded\. The server hit/,
    );
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await settle();
    expect(texts()).toEqual(['message 9']);
  });

  it('shows reactions with counts, pressed where the reader reacted', async () => {
    const reactions = [
      { emoji: '🎉', memberIds: [1, 2] },
      { emoji: '👀', memberIds: [2] },
      { emoji: '💤', memberIds: [] },
    ];
    await connectChat({ messages: [chatMessage(1, { reactions })] });
    const items = [...list().querySelectorAll('.reaction[aria-pressed]')];
    expect(items.map((item) => item.getAttribute('aria-label'))).toEqual([
      '🎉: 2 reactions, including yours',
      '👀: 1 reaction',
    ]);
    expect(items.map((item) => item.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  });

  it('marks silent messages and messages that mention the reader', async () => {
    await connectChat({
      messages: [
        chatMessage(1, { silent: true }),
        chatMessage(2, { content: 'hi <@1>', mentions: [1], minute: 30 }),
      ],
    });
    expect(within(list()).getByRole('img', { name: 'Sent without notifications' })).toBeDefined();
    expect(within(list()).getByText('@Ana').closest('li')?.classList).toContain('message--mention');
  });

  it('previews replies, fetching originals that are not loaded, and says when one was deleted', async () => {
    const messages = [
      chatMessage(5, { content: 'the original ||secret||' }),
      ...Array.from({ length: PAGE_SIZE }, (_, n) => chatMessage(10 + n)),
      chatMessage(70, { replyTo: 5, authorId: 1 }),
      chatMessage(71, { replyTo: 3, authorId: 1 }),
      chatMessage(72, { replyTo: 70, authorId: 2 }),
    ];
    const { api, services } = await connectChat({ messages, channels: [general(72)] });
    const lookups = api.requests.filter((request) => request.query.get('limit') === '1');
    expect(lookups.map((request) => request.query.get('around')).sort()).toEqual(['3', '5']);
    const jump = screen.getByRole('button', { name: 'Jump to the replied-to message from Bruno' });
    expect(jump.textContent).toBe('@Brunothe original ▒▒▒▒▒');
    expect(screen.getByText('Original message deleted')).toBeDefined();
    fireEvent.click(
      screen.getByRole('button', { name: 'Jump to the replied-to message from Ana' }),
    );
    await settle();
    expect(list().querySelector('.message--highlight')?.getAttribute('data-key')).toBe(
      'message-70',
    );
    act(() => services.clock.advance(HIGHLIGHT_MS));
    expect(list().querySelector('.message--highlight')).toBeNull();
  });
});
