import type { Message } from '@partycast/protocol';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  type Answer,
  chatMessage,
  connectChat,
  type Request,
  settle,
} from '../../test-support/chat';
import { MAX_REACTIONS } from './emoji';

const row = (id: number) =>
  document.querySelector<HTMLElement>(`[data-key="message-${id}"]`) as HTMLElement;
/** A button of message `id`'s toolbar. */
const tool = (id: number, name: string) =>
  within(within(row(id)).getByRole('toolbar')).getByRole('button', { name });
const reactionCalls = (requests: readonly Request[]) =>
  requests
    .filter((request) => request.path.includes('/reactions/'))
    .map((request) => `${request.method} ${request.path}`);
const reactionAnswer = (answer: Answer) => (request: Request) =>
  request.path.includes('/reactions/') ? answer : undefined;

const laughing = (memberIds: number[]): Message =>
  chatMessage(1, { reactions: [{ emoji: '😂', memberIds }] });

describe('reactions', () => {
  it('toggles the reader’s reaction at once, then follows the server', async () => {
    const { api, push } = await connectChat({ messages: [laughing([2, 3])] });
    api.answer(reactionAnswer({ status: 204 }));
    const chip = () => within(row(1)).getByRole('button', { name: /^😂/ });
    expect(chip().getAttribute('aria-pressed')).toBe('false');
    expect(chip().getAttribute('aria-label')).toBe('😂: 2 reactions');
    fireEvent.click(chip());
    expect(chip().getAttribute('aria-pressed')).toBe('true');
    expect(chip().getAttribute('aria-label')).toBe('😂: 3 reactions, including yours');
    await settle();
    await push({ type: 'messageUpdated', message: laughing([2, 3, 1]) });
    fireEvent.click(chip());
    expect(chip().textContent).toBe('😂2');
    await settle();
    await push({ type: 'messageUpdated', message: laughing([2, 3]) });
    expect(reactionCalls(api.requests)).toEqual([
      'PUT /messages/1/reactions/%F0%9F%98%82',
      'DELETE /messages/1/reactions/%F0%9F%98%82',
    ]);
  });

  it('removes the reader’s only reaction, and restores it when the server refuses', async () => {
    const { api } = await connectChat({ messages: [laughing([1])] });
    api.answer(reactionAnswer({ status: 403, body: { error: 'forbidden' } }));
    fireEvent.click(within(row(1)).getByRole('button', { name: '😂: you reacted' }));
    expect(within(row(1)).queryByRole('button', { name: /^😂/ })).toBeNull();
    await settle();
    expect(within(row(1)).getByRole('button', { name: '😂: you reacted' })).toBeDefined();
    expect(screen.getByRole('alert').textContent).toMatch(
      /^The reaction was not changed\. Your role/,
    );
  });

  it('adds the quick reaction in one click, a heart until the reader picks another', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1), chatMessage(2)] });
    api.answer(reactionAnswer({ status: 204 }));
    fireEvent.click(tool(1, 'React with 💜'));
    expect(within(row(1)).getByRole('button', { name: '💜: you reacted' })).toBeDefined();
    expect(tool(1, 'Remove your 💜 reaction')).toBeDefined();
    fireEvent.click(tool(2, 'Add reaction'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '🎉' }));
    await settle();
    expect(tool(1, 'React with 🎉')).toBeDefined();
    expect(tool(2, 'Remove your 🎉 reaction')).toBeDefined();
    fireEvent.click(tool(2, 'Remove your 🎉 reaction'));
    expect(within(row(2)).queryByRole('button', { name: /^🎉/ })).toBeNull();
    await settle();
    expect(reactionCalls(api.requests)).toEqual([
      'PUT /messages/1/reactions/%F0%9F%92%9C',
      'PUT /messages/2/reactions/%F0%9F%8E%89',
      'DELETE /messages/2/reactions/%F0%9F%8E%89',
    ]);
  });

  it('takes a refused quick reaction back, and keeps the quick emoji when one is refused', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)] });
    api.answer(reactionAnswer({ status: 403, body: { error: 'forbidden' } }));
    fireEvent.click(tool(1, 'React with 💜'));
    expect(within(row(1)).getByRole('button', { name: '💜: you reacted' })).toBeDefined();
    await settle();
    expect(within(row(1)).queryByRole('button', { name: /^💜/ })).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/^The reaction was not changed\. /);
    fireEvent.click(tool(1, 'Add reaction'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '🎉' }));
    await settle();
    expect(tool(1, 'React with 💜')).toBeDefined();
  });

  it('offers no quick reaction where the message has no room for another emoji', async () => {
    const full = Array.from({ length: MAX_REACTIONS }, (_, index) => ({
      emoji: String.fromCodePoint(0x1f600 + index),
      memberIds: [2],
    }));
    await connectChat({ messages: [chatMessage(1, { reactions: full })] });
    const toolbar = within(row(1)).getByRole('toolbar');
    expect(within(toolbar).queryByRole('button', { name: /^React with/ })).toBeNull();
    expect(within(toolbar).getByRole('button', { name: 'Add reaction' })).toBeDefined();
  });

  it('adds one from the picker, moving through it with the arrow keys', async () => {
    const { api } = await connectChat({ messages: [chatMessage(1)] });
    api.answer(reactionAnswer({ status: 204 }));
    const opener = tool(1, 'Add reaction');
    opener.focus();
    fireEvent.click(opener);
    const picker = screen.getByRole('dialog', { name: 'Add a reaction' });
    const emoji = within(picker).getAllByRole('button').slice(0, 40);
    expect(document.activeElement).toBe(emoji[0]);
    fireEvent.keyDown(emoji[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(emoji[8]);
    fireEvent.keyDown(emoji[8] as HTMLElement, { key: 'ArrowRight' });
    expect(document.activeElement?.textContent).toBe('😮');
    fireEvent.keyDown(emoji[8] as HTMLElement, { key: 'x' });
    fireEvent.click(document.activeElement as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(within(row(1)).getByRole('button', { name: '😮: you reacted' })).toBeDefined();
    await settle();
    expect(reactionCalls(api.requests)).toEqual(['PUT /messages/1/reactions/%F0%9F%98%AE']);
  });

  it('takes any single emoji typed into the picker, and refuses anything else', async () => {
    const { api } = await connectChat({ messages: [laughing([2])] });
    api.answer(reactionAnswer({ status: 204 }));
    fireEvent.click(tool(1, 'Add reaction'));
    const field = screen.getByRole('textbox', { name: 'Or type any emoji' });
    fireEvent.change(field, { target: { value: 'lol' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('alert').textContent).toBe('Type or paste a single emoji.');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(field, { target: { value: ' 🦄 ' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.submit(field);
    await settle();
    expect(reactionCalls(api.requests)).toEqual(['PUT /messages/1/reactions/%F0%9F%A6%84']);
  });

  it('keeps to twenty different emoji, and explains the server’s reaction_limit', async () => {
    const reactions = Array.from({ length: MAX_REACTIONS }, (_, n) => ({
      emoji: String.fromCodePoint(0x1f600 + n),
      memberIds: [2],
    }));
    const full = chatMessage(1, { reactions });
    const { api } = await connectChat({ messages: [full, chatMessage(2)] });
    api.answer(reactionAnswer({ status: 409, body: { error: 'reaction_limit' } }));
    fireEvent.click(tool(1, 'Add reaction'));
    const picker = screen.getByRole('dialog');
    expect(within(picker).getByRole('button', { name: '👍' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(
      within(picker).getByRole('button', { name: '😂' }).getAttribute('aria-disabled'),
    ).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Or type any emoji' }), {
      target: { value: '🦄' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('alert').textContent).toMatch(/already has 20 different reactions/);
    fireEvent.keyDown(picker, { key: 'Escape' });
    fireEvent.click(tool(2, 'Add reaction'));
    fireEvent.click(screen.getByRole('button', { name: '👍' }));
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(
      'The reaction was not changed. This message already has as many different reactions as it can hold. Dismiss',
    );
    expect(within(row(2)).queryByRole('button', { name: /^👍/ })).toBeNull();
    expect(reactionCalls(api.requests)).toHaveLength(1);
  });

  it('keeps a full message’s picker usable from the keyboard, and closes it on Escape', async () => {
    const reactions = Array.from({ length: MAX_REACTIONS }, (_, n) => ({
      emoji: String.fromCodePoint(0x1f600 + n),
      memberIds: [2],
    }));
    const { api } = await connectChat({ messages: [chatMessage(1, { reactions })] });
    const opener = tool(1, 'Add reaction');
    opener.focus();
    fireEvent.click(opener);
    const picker = screen.getByRole('dialog', { name: 'Add a reaction' });
    const thumbs = within(picker).getByRole('button', { name: '👍' });
    expect(thumbs.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(thumbs);
    fireEvent.keyDown(thumbs, { key: 'ArrowRight' });
    expect(picker.contains(document.activeElement)).toBe(true);
    fireEvent.click(thumbs);
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(reactionCalls(api.requests)).toEqual([]);
  });

  it('lets the reader join an emoji already there on a full message, from its menu', async () => {
    const reactions = Array.from({ length: MAX_REACTIONS }, (_, n) => ({
      emoji: String.fromCodePoint(0x1f600 + n),
      memberIds: [2],
    }));
    const { api } = await connectChat({ messages: [chatMessage(1, { reactions })] });
    fireEvent.contextMenu(row(1));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add reaction' }));
    const field = screen.getByRole('textbox', { name: 'Or type any emoji' });
    fireEvent.change(field, { target: { value: '😀' } });
    fireEvent.submit(field);
    await settle();
    expect(reactionCalls(api.requests)).toEqual(['PUT /messages/1/reactions/%F0%9F%98%80']);
  });

  it('speaks Brazilian Portuguese', async () => {
    await connectChat({ locale: 'pt-BR', messages: [laughing([1, 2])] });
    expect(
      within(row(1)).getByRole('button', { name: '😂: 2 reações, incluindo a sua' }),
    ).toBeDefined();
    fireEvent.click(tool(1, 'Adicionar reação'));
    expect(screen.getByRole('dialog', { name: 'Adicionar uma reação' })).toBeDefined();
    expect(screen.getByRole('textbox', { name: 'Ou digite qualquer emoji' })).toBeDefined();
    expect(screen.getByRole('group', { name: 'Emojis' })).toBeDefined();
  });
});
