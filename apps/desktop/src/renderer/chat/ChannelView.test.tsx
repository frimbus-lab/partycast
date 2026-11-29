import { build } from '@partycast/testing';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TYPING_INTERVAL_MS } from '../connection/realtime-status';
import { TYPING_TTL_MS } from '../store/server-state';
import {
  chatMessage,
  connectChat,
  fakeScrollGeometry,
  type Request,
  scrollList,
  settle,
} from '../test-support/chat';
import { ANNOUNCE_DELAY_MS, MIN_GAP_MS } from './arrival-queue';
import { TYPING_ANNOUNCE_MS } from './ChatAnnouncer';
import { MAX_MESSAGE_LENGTH } from './composer/message-rules';
import { MARK_READ_INTERVAL_MS } from './read-marker';

const composer = () => screen.getByRole('textbox', { name: 'Message #general' });
const type = (text: string) => fireEvent.change(composer(), { target: { value: text } });
const enter = (shiftKey = false) => fireEvent.keyDown(composer(), { key: 'Enter', shiftKey });
const sends = (requests: readonly Request[]) =>
  requests.filter((request) => request.method === 'POST');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sending', () => {
  it('sends on Enter, shows the message at once, and shows it once when it is created', async () => {
    const { api, push } = await connectChat({ messages: [chatMessage(1)] });
    const created = chatMessage(2, { authorId: 1, content: 'hello **all**' });
    api.answer((request) =>
      request.method === 'POST' ? { status: 201, body: created } : undefined,
    );
    type('hello **all**');
    enter(true);
    expect(sends(api.requests)).toHaveLength(0);
    enter();
    expect(composer()).toHaveProperty('value', '');
    expect(document.querySelector('.message--pending')?.textContent).toContain('hello all');
    await push({ type: 'messageCreated', message: created });
    await settle();
    expect(sends(api.requests)[0]).toMatchObject({
      path: '/channels/1/messages',
      body: { content: 'hello **all**' },
    });
    expect(Object.keys(sends(api.requests)[0]?.body as object)).toEqual(['content']);
    expect(document.querySelector('.message--pending')).toBeNull();
    expect(screen.getAllByText('all')).toHaveLength(1);
  });

  it('keeps a failed message in place with its reason, to retry or discard', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)] });
    api.answer((request) =>
      request.method === 'POST' ? { status: 403, body: { error: 'forbidden' } } : undefined,
    );
    type('too fast');
    enter();
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(
      'Not sent. Your role on this server does not allow that. Retry Discard',
    );
    api.answer((request) =>
      request.method === 'POST'
        ? { status: 201, body: chatMessage(2, { authorId: 1, content: 'too fast' }) }
        : undefined,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await settle();
    expect(document.querySelector('.message--failed')).toBeNull();
    expect(screen.getByText('too fast')).toBeDefined();
  });

  it('keeps a failed message when the reader switches channels and back', async () => {
    const clips = build('Channel', { id: 2, name: 'clips', kind: 'text', position: 1 });
    const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
    const { api } = await connectChat({ messages: [], channels: [general, clips] });
    api.answer((request) =>
      request.method === 'POST' ? { status: 403, body: { error: 'forbidden' } } : undefined,
    );
    type('kept for later');
    enter();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^clips/ }));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: /^general/ }));
    await settle();
    expect(screen.getByText('kept for later')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined();
  });

  it('discards a failed message', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)] });
    api.answer((request) =>
      request.method === 'POST' ? { status: 500, body: { error: 'internal' } } : undefined,
    );
    type('rejected');
    enter();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByText('rejected')).toBeNull();
  });

  it('ignores sending an empty or blank message, with Send disabled', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)] });
    const send = () => screen.getByRole('button', { name: 'Send' });
    expect(send()).toHaveProperty('disabled', true);
    enter();
    type(' \n\t ');
    expect(send()).toHaveProperty('disabled', true);
    enter();
    fireEvent.submit(composer());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(composer()).toHaveProperty('value', ' \n\t ');
    expect(composer().getAttribute('aria-invalid')).toBe('false');
    type(' hi');
    expect(send()).toHaveProperty('disabled', false);
    expect(sends(api.requests)).toHaveLength(0);
  });

  it('returns focus to the composer after sending with the Send button', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)] });
    const send = screen.getByRole('button', { name: 'Send' });
    type('hi');
    send.focus();
    fireEvent.click(send);
    expect(composer()).toHaveProperty('value', '');
    expect(send).toHaveProperty('disabled', true);
    expect(document.activeElement).toBe(composer());
    await settle();
    expect(sends(api.requests)).toHaveLength(1);
  });

  it('explains what the server would refuse, and counts down near the limit', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)], locale: 'pt-BR' });
    const box = () => screen.getByRole('textbox', { name: 'Mensagem em #general' });
    fireEvent.change(box(), { target: { value: 'a'.repeat(MAX_MESSAGE_LENGTH - 1) } });
    expect(screen.getByText('Resta 1 caractere')).toBeDefined();
    fireEvent.change(box(), { target: { value: 'a'.repeat(MAX_MESSAGE_LENGTH + 2) } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(screen.getAllByText('2 caracteres acima do limite')).toHaveLength(2);
    fireEvent.change(box(), { target: { value: 'sino\u0007' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Remova os caracteres de controle invisíveis antes de enviar.',
    );
    expect(sends(api.requests)).toHaveLength(0);
  });

  it('tells the server the member is typing, at most once per interval', async () => {
    const { socket, services } = await connectChat({ messages: [chatMessage(1)] });
    type('h');
    type('he');
    type('');
    act(() => services.clock.advance(TYPING_INTERVAL_MS));
    type('hey');
    expect(socket.sent.filter((frame) => frame.type === 'typing')).toEqual([
      { type: 'typing', channelId: 1 },
      { type: 'typing', channelId: 1 },
    ]);
  });
});

const trio = [
  build('Member', { id: 1, nickname: 'Ana' }),
  build('Member', { id: 2, nickname: 'Bruno' }),
  build('Member', { id: 3, nickname: 'Carla' }),
];
/** The lines of the latest announcement of arriving messages. */
const spoken = () =>
  [...screen.getByRole('log', { name: 'New messages' }).querySelectorAll('p')].map(
    (line) => line.textContent,
  );

describe('around the list', () => {
  it('says who is typing until it expires, without the reader', async () => {
    const members = [
      build('Member', { id: 1, nickname: 'Ana' }),
      build('Member', { id: 2, nickname: 'Bruno' }),
      build('Member', { id: 3, nickname: 'Carla' }),
    ];
    const { push, services } = await connectChat({ members, messages: [chatMessage(1)] });
    const line = () => document.querySelector('.typing')?.textContent;
    await push({ type: 'typing', channelId: 1, memberId: 2 });
    await push({ type: 'typing', channelId: 1, memberId: 1 });
    expect(line()).toBe('Bruno is typing…');
    await push({ type: 'typing', channelId: 1, memberId: 3 });
    expect(line()).toBe('Bruno and Carla are typing…');
    await push({ type: 'typing', channelId: 2, memberId: 3 });
    act(() => services.clock.advance(TYPING_TTL_MS));
    expect(line()).toBe('');
  });

  it('announces others’ new messages in batches, and who is typing at most every 10 seconds', async () => {
    const { push, services } = await connectChat({ members: trio, messages: [chatMessage(1)] });
    const typing = screen.getByRole('log', { name: 'Who is typing' });
    await push({ type: 'messageCreated', message: chatMessage(2, { content: 'hello' }) });
    await push({ type: 'messageCreated', message: chatMessage(3, { authorId: 1 }) });
    await push({ type: 'messageCreated', message: { ...chatMessage(4), channelId: 2 } });
    const mention = chatMessage(5, { authorId: 3, content: 'look <@1>', mentions: [1] });
    await push({ type: 'messageCreated', message: mention });
    expect(spoken()).toEqual([]);
    act(() => services.clock.advance(ANNOUNCE_DELAY_MS));
    expect(spoken()).toEqual(['Bruno: hello', 'Carla mentioned you: look @Ana']);
    const row = document.querySelector('[data-key="message-5"] .message__content');
    expect(row?.querySelector('.visually-hidden')?.textContent).toBe('Mentions you. ');
    await push({ type: 'typing', channelId: 1, memberId: 2 });
    expect(typing.textContent).toBe('Bruno is typing…');
    await push({ type: 'typing', channelId: 1, memberId: 3 });
    expect(document.querySelector('.typing')?.textContent).toBe('Bruno and Carla are typing…');
    expect(typing.textContent).toBe('Bruno is typing…');
    act(() => services.clock.advance(TYPING_TTL_MS));
    expect(document.querySelector('.typing')?.textContent).toBe('');
    expect(typing.textContent).toBe('Bruno is typing…');
    act(() => services.clock.advance(TYPING_ANNOUNCE_MS - TYPING_TTL_MS));
    expect(typing.textContent).toBe('');
  });

  it('never announces a message deleted before it is spoken, and speaks an edit as edited', async () => {
    const { push, services } = await connectChat({ members: trio, messages: [chatMessage(1)] });
    await push({ type: 'messageCreated', message: chatMessage(2, { content: 'oops' }) });
    await push({ type: 'messageCreated', message: chatMessage(3, { content: 'typo' }) });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 2 });
    await push({ type: 'messageUpdated', message: chatMessage(3, { content: 'fixed' }) });
    act(() => services.clock.advance(ANNOUNCE_DELAY_MS));
    expect(spoken()).toEqual(['Bruno: fixed']);
    await push({ type: 'messageCreated', message: chatMessage(4, { content: 'gone' }) });
    await push({ type: 'messageDeleted', channelId: 1, messageId: 4 });
    act(() => services.clock.advance(MIN_GAP_MS));
    expect(spoken()).toEqual(['Bruno: fixed']);
  });

  it('speaks nothing of a channel the reader left before its batch was due', async () => {
    const clips = build('Channel', { id: 2, name: 'clips', kind: 'text', position: 1 });
    const general = build('Channel', { id: 1, name: 'general', kind: 'text', position: 0 });
    const { push, services } = await connectChat({
      members: trio,
      messages: [chatMessage(1)],
      channels: [general, clips],
    });
    await push({ type: 'messageCreated', message: chatMessage(2, { content: 'hello' }) });
    fireEvent.click(screen.getByRole('button', { name: /^clips/ }));
    await settle();
    expect(services.clock.pending()).not.toContain(ANNOUNCE_DELAY_MS);
    act(() => services.clock.advance(ANNOUNCE_DELAY_MS));
    expect(spoken()).toEqual([]);
  });

  it('marks read as messages reach the viewport while the window has focus, throttled', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const restore = fakeScrollGeometry();
    try {
      const { api, push, services } = await connectChat({
        messages: [chatMessage(1), chatMessage(2)],
        readStates: [{ channelId: 1, lastReadId: 1, mentions: 0 }],
      });
      const marks = () => api.requests.filter((request) => request.method === 'PUT');
      expect(marks().map((request) => request.body)).toEqual([{ messageId: 2 }]);
      await push({ type: 'messageCreated', message: chatMessage(3) });
      await push({ type: 'messageCreated', message: chatMessage(4) });
      expect(marks()).toHaveLength(1);
      await act(async () => services.clock.advance(MARK_READ_INTERVAL_MS));
      expect(marks().map((request) => request.body)).toEqual([{ messageId: 2 }, { messageId: 4 }]);
      expect(marks()[0]?.path).toBe('/channels/1/read');
    } finally {
      restore();
    }
  });

  it('marks read what a larger window shows, once it is resized', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const size = { viewport: 0 };
    const restore = fakeScrollGeometry(10_000, size);
    try {
      const { api } = await connectChat({
        messages: [chatMessage(1), chatMessage(2)],
        readStates: [{ channelId: 1, lastReadId: 1, mentions: 0 }],
      });
      const marks = () => api.requests.filter((request) => request.method === 'PUT');
      expect(marks()).toEqual([]);
      size.viewport = 500;
      await act(async () => window.dispatchEvent(new Event('resize')));
      expect(marks().map((request) => request.body)).toEqual([{ messageId: 2 }]);
    } finally {
      restore();
    }
  });

  it('does not mark read while the window is in the background', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const restore = fakeScrollGeometry();
    try {
      const { api } = await connectChat({
        messages: [chatMessage(1), chatMessage(2)],
        readStates: [{ channelId: 1, lastReadId: 1, mentions: 0 }],
      });
      expect(api.requests.filter((request) => request.method === 'PUT')).toEqual([]);
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      await act(async () => window.dispatchEvent(new Event('focus')));
      expect(api.requests.filter((request) => request.method === 'PUT')).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it('opens at the first unread message, and offers it again from the present', async () => {
    const restore = fakeScrollGeometry();
    try {
      const messages = [
        chatMessage(3),
        ...Array.from({ length: 60 }, (_, n) => chatMessage(10 + n)),
      ];
      const { api } = await connectChat({
        messages,
        readStates: [{ channelId: 1, lastReadId: 3, mentions: 0 }],
      });
      const afters = () => api.requests.filter((request) => request.query.get('after') === '3');
      expect(afters()).toHaveLength(1);
      const first = () => document.querySelector('[data-key="unread"]')?.nextElementSibling;
      expect(first()?.getAttribute('data-key')).toBe('message-10');
      expect(document.querySelector<HTMLElement>('.chat__scroller')?.scrollTop).toBe(0);
      fireEvent.click(screen.getByRole('button', { name: 'Jump to present' }));
      await settle();
      expect(document.querySelector('[data-key="unread"]')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /^More than 50 new messages since/ }));
      await settle();
      expect(afters()).toHaveLength(2);
      expect(first()?.getAttribute('data-key')).toBe('message-10');
    } finally {
      restore();
    }
  });

  it('follows at the bottom; scrolled up, it counts arrivals until the reader jumps back', async () => {
    const restore = fakeScrollGeometry();
    try {
      const { push } = await connectChat({ messages: [chatMessage(1), chatMessage(2)] });
      const scroller = () => document.querySelector<HTMLElement>('.chat__scroller');
      expect(scroller()?.scrollTop).toBe(9500);
      expect(screen.queryByRole('button', { name: /^Jump to present/ })).toBeNull();
      scrollList(2000);
      await push({ type: 'messageCreated', message: chatMessage(3) });
      await push({ type: 'messageCreated', message: chatMessage(4) });
      expect(scroller()?.scrollTop).toBe(2000);
      const jump = screen.getByRole('button', { name: 'Jump to present, 2 new messages' });
      expect(jump.textContent).toBe('2');
      fireEvent.click(jump);
      await settle();
      expect(screen.queryByRole('button', { name: /^Jump to present/ })).toBeNull();
      expect(scroller()?.scrollTop).toBe(9500);
      await push({ type: 'messageCreated', message: chatMessage(5) });
      expect(screen.queryByRole('button', { name: /^Jump to present/ })).toBeNull();
      expect(scroller()?.scrollTop).toBe(9500);
    } finally {
      restore();
    }
  });
});

describe('links and presence', () => {
  it('opens links through the bridge', async () => {
    const { services } = await connectChat({
      messages: [chatMessage(1, { content: 'see https://example.com/x' })],
    });
    fireEvent.click(screen.getByRole('link', { name: 'https://example.com/x' }));
    expect(services.bridge.app.openExternal).toHaveBeenCalledWith('https://example.com/x');
  });

  it('shows idle members in the member list and on avatars', async () => {
    const { push } = await connectChat({ messages: [chatMessage(1)], online: [1, 2] });
    await push({ type: 'presence', memberId: 2, online: true, status: 'idle' });
    const members = screen.getByRole('complementary', { name: /Members/ });
    expect(members.textContent).toContain('Bruno, Idle');
    expect(document.querySelector('.message .avatar__presence')?.className).toContain('--idle');
  });
});
