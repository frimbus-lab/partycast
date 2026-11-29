import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  type Answer,
  chatMessage,
  connectChat,
  ME,
  type Request,
  settle,
} from '../../test-support/chat';
import { CONFIRM_GRACE_MS } from './useOverlay';

const row = (id: number) =>
  document.querySelector<HTMLElement>(`[data-key="message-${id}"]`) as HTMLElement;
const inRow = (id: number) => within(row(id));
/** The muted row a deleted message leaves. */
const placeholder = (id: number) => document.querySelector(`[data-key="deleted-${id}"]`);
const composer = () => screen.getByRole('textbox', { name: 'Message #general' });
const changes = (requests: readonly Request[]) =>
  requests.filter((request) => request.method !== 'GET' && !request.path.endsWith('/read'));

/** `message` as sent by someone who is no longer a member. */
const former = ({ authorId: _, ...rest }: Message): Message => rest;

/** Answers requests with `method` from `answer`, and leaves the rest to the fixture. */
const answering =
  (method: string, answer: (request: Request) => Answer | Promise<Answer>) => (request: Request) =>
    request.method === method ? answer(request) : undefined;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('editing', () => {
  it('edits the member’s message in place: Enter saves at once, and the server’s update follows', async () => {
    const own = chatMessage(1, { authorId: 1, content: 'first' });
    const { api, push } = await connectChat({ messages: [own] });
    const saved = { ...own, content: 'second', editedAt: own.createdAt + 60 };
    api.answer(answering('PATCH', () => ({ status: 200, body: saved })));
    fireEvent.click(inRow(1).getByRole('button', { name: 'Edit' }));
    const editor = screen.getByRole('textbox', { name: 'Edit message' });
    expect(editor).toHaveProperty('value', 'first');
    expect(document.activeElement).toBe(editor);
    fireEvent.change(editor, { target: { value: 'second' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
    expect(row(1).textContent).toContain('second');
    expect(row(1).textContent).toContain('(edited)');
    expect(document.activeElement).toBe(row(1));
    await settle();
    expect(changes(api.requests)).toMatchObject([
      { method: 'PATCH', path: '/messages/1', body: { content: 'second' } },
    ]);
    await push({ type: 'messageUpdated', message: saved });
    expect(row(1).textContent).toContain('second');
  });

  it('edits the last own message with Up in an empty composer, and Escape goes back', async () => {
    const messages = [
      chatMessage(1, { authorId: 1, content: 'older' }),
      chatMessage(2, { authorId: 1, content: 'mine' }),
      chatMessage(3, { authorId: 2, content: 'theirs' }),
    ];
    const { api } = await connectChat({ messages });
    fireEvent.change(composer(), { target: { value: 'draft' } });
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
    fireEvent.change(composer(), { target: { value: '' } });
    fireEvent.keyDown(composer(), { key: 'ArrowUp', shiftKey: true });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    const editor = inRow(2).getByRole('textbox', { name: 'Edit message' });
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
    expect(document.activeElement).toBe(composer());
    expect(changes(api.requests)).toEqual([]);
  });

  it('does nothing on Up when the member has written nothing loaded', async () => {
    await connectChat({ messages: [chatMessage(1)] });
    fireEvent.keyDown(composer(), { key: 'ArrowUp' });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
  });

  it('checks an edit with the message rules, and saves nothing unchanged', async () => {
    const { api } = await connectChat({
      messages: [chatMessage(1, { authorId: 1, content: 'same' })],
    });
    fireEvent.click(inRow(1).getByRole('button', { name: 'Edit' }));
    const editor = screen.getByRole('textbox', { name: 'Edit message' });
    fireEvent.change(editor, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe('Type a message first.');
    expect(editor.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(editor, { target: { value: 'same' } });
    fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true });
    expect(screen.getByRole('textbox', { name: 'Edit message' })).toBeDefined();
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
    await settle();
    expect(changes(api.requests)).toEqual([]);
  });

  it('undoes an edit the server refuses, and says why', async () => {
    const { api } = await connectChat({
      messages: [chatMessage(1, { authorId: 1, content: 'kept' })],
    });
    api.answer(answering('PATCH', () => ({ status: 403, body: { error: 'forbidden' } })));
    fireEvent.click(inRow(1).getByRole('button', { name: 'Edit' }));
    const editor = screen.getByRole('textbox', { name: 'Edit message' });
    fireEvent.change(editor, { target: { value: 'refused' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    await settle();
    expect(row(1).textContent).toContain('kept');
    expect(row(1).textContent).not.toContain('(edited)');
    const notice = screen.getByRole('alert');
    expect(notice.textContent).toBe(
      'Your edit was not saved. Your role on this server does not allow that. Dismiss',
    );
    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets an accepted edit go after a grace period when no event confirms it', async () => {
    const own = chatMessage(1, { authorId: 1, content: 'before' });
    const { api, services } = await connectChat({ messages: [own] });
    api.answer(answering('PATCH', () => ({ status: 200, body: { ...own, content: 'after' } })));
    fireEvent.click(inRow(1).getByRole('button', { name: 'Edit' }));
    const editor = screen.getByRole('textbox', { name: 'Edit message' });
    fireEvent.change(editor, { target: { value: 'after' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    await settle();
    expect(row(1).textContent).toContain('after');
    act(() => services.clock.advance(CONFIRM_GRACE_MS));
    expect(row(1).textContent).toContain('before');
  });
});

describe('deleting', () => {
  it('asks first, keeping focus in the question, and deletes at once when confirmed', async () => {
    const { api, push } = await connectChat({
      messages: [chatMessage(1, { authorId: 1, content: 'bye' }), chatMessage(2)],
    });
    api.answer(answering('DELETE', () => ({ status: 204 })));
    const button = inRow(1).getByRole('button', { name: 'Delete' });
    button.focus();
    fireEvent.click(button);
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this message?' });
    expect(dialog.textContent).toContain('This cannot be undone.');
    expect(dialog.textContent).toContain('bye');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }),
    );
    expect(row(1)).toBeNull();
    expect(placeholder(1)?.textContent).toBe('Message deleted');
    expect(document.activeElement).toBe(row(2));
    await settle();
    expect(changes(api.requests)).toMatchObject([{ method: 'DELETE', path: '/messages/1' }]);
    await push({ type: 'messageDeleted', channelId: 1, messageId: 1 });
    expect(row(1)).toBeNull();
    expect(placeholder(1)?.textContent).toBe('Message deleted');
  });

  it('deletes without asking on Shift+click, and restores the message if the server refuses', async () => {
    const { api } = await connectChat({
      messages: [chatMessage(1, { authorId: 1, content: 'stays' })],
    });
    let refuse: (answer: Answer) => void = () => undefined;
    const held = new Promise<Answer>((resolve) => {
      refuse = resolve;
    });
    api.answer(answering('DELETE', () => held));
    fireEvent.click(inRow(1).getByRole('button', { name: 'Delete' }), { shiftKey: true });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(row(1)).toBeNull();
    expect(placeholder(1)).not.toBeNull();
    await act(async () => refuse({ status: 500, body: { error: 'internal' } }));
    await settle();
    expect(row(1).textContent).toContain('stays');
    expect(placeholder(1)).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/^The message was not deleted\. /);
  });

  it('offers members only their own messages, and moderators everyone’s', async () => {
    const member = build('Member', { id: 1, nickname: 'Ana', role: 'member' });
    const first = await connectChat({ me: member, messages: [chatMessage(1, { authorId: 2 })] });
    expect(inRow(1).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(inRow(1).queryByRole('button', { name: 'Edit' })).toBeNull();
    first.unmount();
    const moderator = { ...member, role: 'moderator' } as typeof member;
    await connectChat({ me: moderator, messages: [chatMessage(1, { authorId: 2 })] });
    expect(inRow(1).queryByRole('button', { name: 'Edit' })).toBeNull();
    fireEvent.click(inRow(1).getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete Bruno’s message?' });
    expect(dialog.textContent).toContain('audit log');
  });
});

describe('replying', () => {
  const sent = (requests: readonly Request[]) =>
    requests.filter((request) => request.method === 'POST').map((request) => request.body);

  it('replies with a mention by default, or without one, and Escape cancels', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1, { content: 'question' })] });
    api.answer(answering('POST', () => ({ status: 500, body: { error: 'internal' } })));
    fireEvent.click(inRow(1).getByRole('button', { name: 'Reply' }));
    expect(document.activeElement).toBe(composer());
    expect(document.querySelector('.reply-bar')?.textContent).toContain('Replying to Bruno');
    const ping = screen.getByRole('button', { name: 'Mention' });
    expect(ping.getAttribute('aria-pressed')).toBe('true');
    fireEvent.change(composer(), { target: { value: 'answer' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    expect(document.querySelector('.reply-bar')).toBeNull();
    fireEvent.click(inRow(1).getByRole('button', { name: 'Reply' }));
    const icon = () =>
      screen.getByRole('button', { name: 'Mention' }).querySelector('path')?.getAttribute('d');
    const on = icon();
    fireEvent.click(screen.getByRole('button', { name: 'Mention' }));
    expect(screen.getByRole('button', { name: 'Mention' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    // The state shows in the icon too, not in colour alone.
    expect(icon()).not.toBe(on);
    fireEvent.change(composer(), { target: { value: 'quietly' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    fireEvent.click(inRow(1).getByRole('button', { name: 'Reply' }));
    fireEvent.keyDown(composer(), { key: 'Escape' });
    expect(document.querySelector('.reply-bar')).toBeNull();
    fireEvent.change(composer(), { target: { value: 'plain' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(sent(api.requests)).toEqual([
      { content: 'answer', replyTo: 1, mentionReplied: true },
      { content: 'quietly', replyTo: 1 },
      { content: 'plain' },
    ]);
  });

  it('cannot mention the member themselves or a former member', async () => {
    const messages = [chatMessage(1, { authorId: 1 }), former(chatMessage(2))];
    const { api } = await connectChat({ messages });
    api.answer(answering('POST', () => ({ status: 500, body: { error: 'internal' } })));
    fireEvent.click(inRow(1).getByRole('button', { name: 'Reply' }));
    expect(screen.queryByRole('button', { name: 'Mention' })).toBeNull();
    fireEvent.click(inRow(2).getByRole('button', { name: 'Reply' }));
    expect(document.querySelector('.reply-bar')?.textContent).toContain('former member');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel reply' }));
    expect(document.querySelector('.reply-bar')).toBeNull();
    fireEvent.click(inRow(1).getByRole('button', { name: 'Reply' }));
    fireEvent.change(composer(), { target: { value: 'self' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    await settle();
    expect(sent(api.requests)).toEqual([{ content: 'self', replyTo: 1 }]);
  });
});

describe('the feed and its menus', () => {
  it('puts one message in the tab order and moves between them with the arrow keys', async () => {
    await connectChat({ messages: [chatMessage(1), chatMessage(2), chatMessage(3)] });
    const feed = screen.getByRole('feed', { name: 'Messages in #general' });
    const articles = within(feed).getAllByRole('article');
    expect(articles.map((article) => article.tabIndex)).toEqual([-1, -1, 0]);
    expect(articles.map((article) => article.getAttribute('aria-posinset'))).toEqual([
      '1',
      '2',
      '3',
    ]);
    expect(articles[0]?.getAttribute('aria-setsize')).toBe('3');
    expect(articles[0]?.getAttribute('aria-describedby')).toBe('message-1-content');
    act(() => articles[2]?.focus());
    fireEvent.keyDown(articles[2] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(articles[1]);
    expect(articles.map((article) => article.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(articles[1] as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(articles[0]);
    fireEvent.keyDown(articles[0] as HTMLElement, { key: 'PageDown' });
    expect(document.activeElement).toBe(articles[1]);
    fireEvent.keyDown(articles[1] as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(articles[2]);
    const toolbar = within(articles[2] as HTMLElement).getByRole('toolbar', {
      name: 'Message actions',
    });
    const buttons = () => within(toolbar).getAllByRole('button');
    /** The toolbar's single tab stop. */
    const stop = () => {
      const stops = buttons().filter((button) => button.tabIndex === 0);
      expect(stops).toHaveLength(1);
      return buttons().indexOf(stops[0] as HTMLElement);
    };
    expect(stop()).toBe(0);
    const [first, second] = buttons();
    first?.focus();
    fireEvent.keyDown(first as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(second);
    expect(stop()).toBe(1);
    expect(within(feed).queryAllByRole('listitem')).toEqual([]);
  });

  it('opens a message’s menu with the keyboard or a right click, and returns focus', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1, { authorId: 1 })] });
    api.answer(answering('DELETE', () => ({ status: 204 })));
    const article = row(1);
    article.focus();
    fireEvent.keyDown(article, { key: 'F10', shiftKey: true });
    const menu = screen.getByRole('menu', { name: 'Message options' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'React with 💜',
      'Add reaction',
      'Reply',
      'Edit',
      'Delete',
    ]);
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[4]);
    fireEvent.keyDown(items[4] as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(article);
    fireEvent.contextMenu(article, { clientX: 10, clientY: 20 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByRole('textbox', { name: 'Edit message' })).toBeDefined();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Edit message' }), { key: 'Escape' });
    expect(document.activeElement).toBe(row(1));
    fireEvent.click(inRow(1).getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }), { shiftKey: true });
    expect(row(1)).toBeNull();
  });

  it('closes a menu on a click outside, without moving focus', async () => {
    await connectChat({ messages: [chatMessage(1)] });
    fireEvent.contextMenu(row(1));
    expect(screen.getByRole('menu')).toBeDefined();
    fireEvent.mouseDown(composer());
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.keyDown(row(1), { key: 'ContextMenu' });
    fireEvent.keyDown(screen.getAllByRole('menuitem')[0] as HTMLElement, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('offers to retry or discard a failed message from its menu', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)] });
    api.answer(answering('POST', () => ({ status: 500, body: { error: 'internal' } })));
    fireEvent.change(composer(), { target: { value: 'lost' } });
    fireEvent.keyDown(composer(), { key: 'Enter' });
    const pending = document.querySelector<HTMLElement>('.message--pending') as HTMLElement;
    fireEvent.contextMenu(pending);
    expect(within(screen.getByRole('menu')).getByText('Sending…')).toBeDefined();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await settle();
    fireEvent.contextMenu(document.querySelector('.message--failed') as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retry' }));
    await settle();
    fireEvent.contextMenu(document.querySelector('.message--failed') as HTMLElement);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Discard' }));
    expect(document.querySelector('.message--pending')).toBeNull();
    expect(api.requests.filter((request) => request.method === 'POST')).toHaveLength(2);
  });

  it('speaks Brazilian Portuguese', async () => {
    await connectChat({ locale: 'pt-BR', me: ME, messages: [chatMessage(1, { authorId: 2 })] });
    const toolbar = inRow(1).getByRole('toolbar', { name: 'Ações da mensagem' });
    const names = within(toolbar)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual([
      'Reagir com 💜',
      'Adicionar reação',
      'Responder',
      'Apagar',
      'Mais ações',
    ]);
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Apagar' }));
    expect(screen.getByRole('alertdialog', { name: 'Apagar a mensagem de Bruno?' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Responder' }));
    expect(document.querySelector('.reply-bar')?.textContent).toContain('Respondendo a Bruno');
    expect(screen.getByRole('button', { name: 'Mencionar' })).toBeDefined();
  });
});
