import type { Message } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MUTE_FOREVER } from '../../shared/notifications';
import { chatMessage, connectChat, settle } from '../test-support/chat';
import { ORIGIN } from '../test-support/render';

const general = build('Channel', {
  id: 1,
  name: 'general',
  kind: 'text',
  position: 0,
  lastMessageId: 10,
});
const clips = build('Channel', {
  id: 2,
  name: 'clips',
  kind: 'text',
  position: 1,
  lastMessageId: 20,
});
const NOW_SECONDS = 1_800_000_000;

/** A message just sent, as the notification rules see the time. */
const fresh = (id: number, overrides: Partial<Message> = {}) =>
  chatMessage(id, { createdAt: NOW_SECONDS, ...overrides });

const channelButton = (name: string) =>
  within(screen.getByRole('navigation', { name: 'Text channels' })).getByRole('button', {
    name: new RegExp(`^${name}`),
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('notifications', () => {
  it('asks the main process for mentions elsewhere, and never for silent, own or viewed messages', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { push, services } = await connectChat({
      channels: [general, clips],
      messages: [chatMessage(10), chatMessage(20, { channelId: 2 })],
    });
    const show = services.bridge.notifications.show;
    await push({
      type: 'messageCreated',
      message: fresh(21, { channelId: 2, mentions: [1], content: 'hey <@1>' }),
    });
    expect(show).toHaveBeenCalledWith({
      origin: ORIGIN,
      channelId: 2,
      messageId: 21,
      channel: 'clips',
      author: 'Bruno',
      body: 'hey @Ana',
      mention: true,
    });
    await push({
      type: 'messageCreated',
      message: fresh(22, { channelId: 2, mentions: [1], silent: true }),
    });
    await push({
      type: 'messageCreated',
      message: fresh(23, { channelId: 2, authorId: 1, mentions: [1] }),
    });
    await push({ type: 'messageCreated', message: fresh(24, { channelId: 1, mentions: [1] }) });
    await push({ type: 'messageCreated', message: fresh(25, { channelId: 2 }) });
    expect(show).toHaveBeenCalledOnce();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await push({ type: 'messageCreated', message: fresh(26, { channelId: 1, mentions: [1] }) });
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('notifies a live message whatever its timestamp, since clocks drift', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { push, services } = await connectChat({
      channels: [general, clips],
      messages: [chatMessage(10)],
    });
    await push({
      type: 'messageCreated',
      message: chatMessage(21, { channelId: 2, mentions: [1] }),
    });
    expect(services.bridge.notifications.show).toHaveBeenCalledOnce();
  });

  it('opens the clicked notification’s channel at its message', async () => {
    const history = Array.from({ length: 60 }, (_, n) => chatMessage(100 + n, { channelId: 2 }));
    const { services } = await connectChat({
      channels: [general, { ...clips, lastMessageId: 159 }],
      messages: history,
    });
    act(() => services.bridge.clickNotification({ origin: ORIGIN, channelId: 2, messageId: 101 }));
    await settle();
    expect(channelButton('clips').getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('.message--highlight')?.getAttribute('data-key')).toBe(
      'message-101',
    );
  });

  it('badges the app icon with unread mentions, leaving out muted channels', async () => {
    const { services } = await connectChat({
      channels: [general, clips],
      readStates: [
        { channelId: 1, lastReadId: 10, mentions: 0 },
        { channelId: 2, lastReadId: 5, mentions: 3 },
      ],
      messages: [chatMessage(10)],
    });
    const badge = services.bridge.notifications.setBadge;
    expect(badge).toHaveBeenLastCalledWith(3);
    await act(() =>
      services.notificationSettings.update({
        scope: { origin: ORIGIN, channelId: 2 },
        muteUntil: MUTE_FOREVER,
      }),
    );
    expect(badge).toHaveBeenLastCalledWith(0);
    expect(channelButton('clips').getAttribute('aria-label')).toBe(
      'clips, unread, 3 mentions, muted',
    );
  });
});

describe('the badge over time', () => {
  it('counts a muted channel’s mentions again once its mute ends', async () => {
    const { services } = await connectChat({
      channels: [general, clips],
      readStates: [
        { channelId: 1, lastReadId: 10, mentions: 0 },
        { channelId: 2, lastReadId: 5, mentions: 3 },
      ],
      messages: [chatMessage(10)],
    });
    const badge = services.bridge.notifications.setBadge;
    const hour = 60 * 60 * 1000;
    const until = services.clock.now() + hour;
    await act(() =>
      services.notificationSettings.update({
        scope: { origin: ORIGIN, channelId: 2 },
        muteUntil: until,
      }),
    );
    expect(badge).toHaveBeenLastCalledWith(0);
    act(() => services.clock.advance(hour - 1));
    expect(badge).toHaveBeenLastCalledWith(0);
    act(() => services.clock.advance(1));
    expect(badge).toHaveBeenLastCalledWith(3);
  });
});

describe('notification settings', () => {
  it('sets a channel’s level and mute from its menu, and marks it read', async () => {
    const { services, api } = await connectChat({
      channels: [general, clips],
      readStates: [
        { channelId: 1, lastReadId: 10, mentions: 0 },
        { channelId: 2, lastReadId: 5, mentions: 0 },
      ],
      messages: [chatMessage(10)],
    });
    const button = channelButton('clips');
    fireEvent.contextMenu(button);
    let menu = screen.getByRole('menu', { name: '#clips options' });
    const radios = within(menu).getAllByRole('menuitemradio');
    expect(radios.map((radio) => [radio.textContent, radio.getAttribute('aria-checked')])).toEqual([
      ['Server default (Only @mentions)', 'true'],
      ['All messages', 'false'],
      ['Only @mentions', 'false'],
      ['Nothing', 'false'],
    ]);
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'All messages' }));
    await settle();
    expect(services.bridge.notifications.update).toHaveBeenCalledWith({
      scope: { origin: ORIGIN, channelId: 2 },
      level: 'all',
    });
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: 'F10', shiftKey: true });
    menu = screen.getByRole('menu');
    expect(
      within(menu)
        .getByRole('menuitemradio', { name: 'All messages' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'For 1 hour' }));
    await settle();
    fireEvent.keyDown(button, { key: 'ContextMenu' });
    menu = screen.getByRole('menu');
    expect(menu.textContent).toMatch(/Muted until/);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Unmute' }));
    await settle();
    fireEvent.contextMenu(channelButton('clips'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark as read' }));
    await settle();
    expect(api.requests.find((request) => request.path === '/channels/2/read')?.body).toEqual({
      messageId: 20,
    });
    fireEvent.contextMenu(channelButton('clips'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Until I turn it back on' }));
    await settle();
    fireEvent.contextMenu(channelButton('clips'));
    expect(screen.getByRole('menu').textContent).toContain('Muted until you turn it back on');
  });

  it('sets the server’s level from the server menu', async () => {
    const { services } = await connectChat({ messages: [chatMessage(1)] });
    const button = screen.getByRole('button', { name: 'Server options' });
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: 'Server options' });
    expect(
      within(menu)
        .getAllByRole('menuitemradio')
        .map((radio) => radio.textContent),
    ).toEqual(['All messages', 'Only @mentions', 'Nothing']);
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Nothing' }));
    await settle();
    expect(services.bridge.notifications.update).toHaveBeenCalledWith({
      scope: { origin: ORIGIN },
      level: 'nothing',
    });
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('speaks Brazilian Portuguese', async () => {
    await connectChat({ locale: 'pt-BR', channels: [general, clips], messages: [chatMessage(10)] });
    fireEvent.click(screen.getByRole('button', { name: 'Opções do servidor' }));
    const menu = screen.getByRole('menu', { name: 'Opções do servidor' });
    expect(within(menu).getByRole('menuitemradio', { name: 'Só @menções' })).toBeDefined();
    expect(within(menu).getByRole('menuitem', { name: 'Até eu reativar' })).toBeDefined();
  });
});
