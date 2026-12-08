import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { chatMessage, connectChat, settle } from '../test-support/chat';

const general = build('Channel', {
  id: 1,
  name: 'general',
  kind: 'text',
  position: 0,
  lastMessageId: 2,
});
const clips = build('Channel', {
  id: 2,
  name: 'clips',
  kind: 'text',
  position: 1,
  lastMessageId: 20,
});
const gameNight = build('Channel', {
  id: 3,
  name: 'game-night',
  kind: 'text',
  position: 2,
  lastMessageId: 30,
});
const channels = [general, clips, gameNight];
const readStates = [
  { channelId: 1, lastReadId: 2, mentions: 0 },
  { channelId: 2, lastReadId: 20, mentions: 0 },
  { channelId: 3, lastReadId: 25, mentions: 1 },
];
const messages = [
  chatMessage(1, { authorId: 1, content: 'mine' }),
  chatMessage(2, { content: 'theirs' }),
  chatMessage(20, { channelId: 2 }),
  chatMessage(30, { channelId: 3 }),
];

const current = () =>
  within(screen.getByRole('navigation', { name: 'Text channels' }))
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-current') === 'page')?.textContent;
const key = (init: KeyboardEventInit) =>
  act(() =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    ),
  );
const row = (id: number) =>
  document.querySelector<HTMLElement>(`[data-key="message-${id}"]`) as HTMLElement;

describe('the quick switcher', () => {
  it('opens on Ctrl+K, finds channels fuzzily with unread first, and jumps to one', async () => {
    await connectChat({ channels, readStates, messages });
    key({ key: 'k', ctrlKey: true });
    const dialog = screen.getByRole('dialog', { name: 'Switch to a channel, server or setting' });
    const field = within(dialog).getByRole('combobox', { name: 'Channel, server or setting' });
    expect(document.activeElement).toBe(field);
    const options = () => within(dialog).getAllByRole('option');
    expect(options()[0]?.textContent).toMatch(/^game-night/);
    expect(options()[0]?.textContent).toContain('unread');
    fireEvent.change(field, { target: { value: 'cl' } });
    const [first, ...rest] = options().map((option) => option.textContent);
    expect(first).toBe('clipsOs Amigos');
    // Settings follow every place that matches.
    expect(rest.every((text) => text?.includes('Settings ·'))).toBe(true);
    expect(field.getAttribute('aria-activedescendant')).toBe(options()[0]?.id);
    fireEvent.change(field, { target: { value: 'e' } });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(options().at(-1)?.getAttribute('aria-selected')).toBe('true');
    fireEvent.change(field, { target: { value: 'clips' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current()).toBe('clips');
    const opener = document.activeElement;
    key({ key: 'k', ctrlKey: true });
    expect(document.activeElement).not.toBe(opener);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('leaves Enter to an input method while it composes', async () => {
    await connectChat({ channels, readStates, messages });
    key({ key: 'k', ctrlKey: true });
    const field = screen.getByRole('combobox');
    fireEvent.change(field, { target: { value: 'clips' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(screen.getByRole('dialog')).toBeDefined();
    expect(current()).toBe('general');
  });

  it('opens a server, takes a click, and says when nothing matches', async () => {
    await connectChat({ channels, readStates, messages });
    key({ key: 'k', ctrlKey: true });
    const field = screen.getByRole('combobox');
    fireEvent.change(field, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing matches.')).toBeDefined();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.change(field, { target: { value: 'amigos' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.queryByRole('dialog')).toBeNull();
    key({ key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'game' } });
    fireEvent.mouseDown(screen.getByRole('option', { name: /game-night/ }));
    await settle();
    expect(current()).toBe('game-night1');
  });
});

describe('keyboard navigation', () => {
  it('moves to the next and previous unread channel with Alt+Shift and the arrows', async () => {
    // Two unread channels, clips and game-night, so the two directions lead to different ones.
    const unread = readStates.map((state) =>
      state.channelId === 2 ? { ...state, lastReadId: 10 } : state,
    );
    await connectChat({ channels, readStates: unread, messages });
    expect(current()).toBe('general');
    key({ key: 'ArrowUp', altKey: true, shiftKey: true });
    await settle();
    expect(current()).toBe('game-night1');
    key({ key: 'ArrowDown', altKey: true, shiftKey: true });
    await settle();
    expect(current()).toMatch(/^clips/);
  });

  it('leaves Alt+Shift and the arrows to the composer, which selects text with them', async () => {
    await connectChat({ channels, readStates, messages });
    const field = screen.getByRole('textbox', { name: 'Message #general' });
    fireEvent.keyDown(field, { key: 'ArrowDown', altKey: true, shiftKey: true });
    await settle();
    expect(current()).toBe('general');
  });

  it('marks the channel read and jumps to the present on Escape', async () => {
    const { api } = await connectChat({
      channels: [general],
      readStates: [{ channelId: 1, lastReadId: 1, mentions: 0 }],
      messages,
    });
    const before = api.requests.length;
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message #general' }), { key: 'Escape' });
    await settle();
    const marks = api.requests
      .slice(before)
      .filter((request) => request.path === '/channels/1/read');
    expect(marks.map((request) => request.body)).toEqual([{ messageId: 2 }]);
  });

  it('gives a focused message its keys: E, R, + and Delete', async () => {
    await connectChat({ channels: [general], messages });
    row(1).focus();
    fireEvent.keyDown(row(1), { key: 'e' });
    const editor = screen.getByRole('textbox', { name: 'Edit message' });
    fireEvent.keyDown(editor, { key: 'Escape' });
    fireEvent.keyDown(row(2), { key: 'e' });
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull();
    fireEvent.keyDown(row(2), { key: 'r' });
    expect(document.querySelector('.reply-bar')?.textContent).toContain('Bruno');
    fireEvent.keyDown(row(2), { key: '+' });
    expect(screen.getByRole('dialog', { name: 'Add a reaction' })).toBeDefined();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.keyDown(row(1), { key: 'Delete' });
    expect(screen.getByRole('alertdialog')).toBeDefined();
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    fireEvent.keyDown(row(1), { key: 'x' });
    fireEvent.keyDown(row(1), { key: 'Delete', shiftKey: true });
    expect(row(1)).toBeNull();
  });

  it('lists the shortcuts on Ctrl+/, in Brazilian Portuguese too', async () => {
    await connectChat({ locale: 'pt-BR', channels: [general], messages });
    key({ key: '/', ctrlKey: true });
    const sheet = screen.getByRole('dialog', { name: 'Atalhos de teclado' });
    expect(sheet.textContent).toContain('Ir para um canal ou servidorCtrlK');
    expect(within(sheet).getAllByRole('term').length).toBeGreaterThan(10);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Pronto' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the member list shortcut', () => {
  it('shows and hides the member list with Ctrl+U, but not under an overlay', async () => {
    await connectChat({ channels, readStates, messages });
    const list = () => screen.queryByRole('complementary');
    expect(list()).not.toBeNull();
    key({ key: 'u', ctrlKey: true });
    await settle();
    expect(list()).toBeNull();
    key({ key: 'u', ctrlKey: true });
    await settle();
    expect(list()).not.toBeNull();
    key({ key: '/', ctrlKey: true });
    key({ key: 'u', ctrlKey: true });
    await settle();
    const sheet = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(sheet).getByText('Show or hide the member list')).toBeDefined();
    expect(list()).not.toBeNull();
  });
});
