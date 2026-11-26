import { build } from '@partycast/testing';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { type Answer, connectChat, type Request, settle } from '../test-support/chat';

const MEMBER = build('Member', { id: 1, nickname: 'Ana', role: 'member' });
/**
 * Two empty channels. `lastMessageId` is set because the schema allows 0, which is no id
 * (chat.md): a generated 0 makes the client refuse the whole channel list.
 */
const channels = [
  build('Channel', { id: 1, name: 'general', kind: 'text', position: 0, lastMessageId: undefined }),
  build('Channel', { id: 2, name: 'clips', kind: 'text', position: 1, lastMessageId: undefined }),
];

/** Answers the channel changes as the server would, echoing the channel. */
function channelAnswers(request: Request): Answer | undefined {
  const body = request.body as { name?: string; position?: number } | undefined;
  if (request.method === 'POST' && request.path === '/channels') {
    const name = body?.name ?? '';
    const created = build('Channel', {
      id: 3,
      name,
      kind: 'text',
      position: 2,
      lastMessageId: undefined,
    });
    return { status: 201, body: created };
  }
  const id = Number(request.path.match(/^\/channels\/(\d+)$/)?.[1]);
  const channel = channels.find((c) => c.id === id);
  if (channel && request.method === 'PATCH') {
    return { status: 200, body: { ...channel, ...body } };
  }
  return channel && request.method === 'DELETE' ? { status: 204 } : undefined;
}

const changes = (requests: readonly Request[]) =>
  requests.filter((r) => r.method !== 'GET' && !r.path.endsWith('/read'));

function channelMenu(name: string) {
  fireEvent.contextMenu(screen.getByRole('button', { name }));
  return screen.getByRole('menu', { name: `#${name} options` });
}

describe('creating channels', () => {
  it('offers a "+" by the channels to admins, and creates and opens the channel', async () => {
    const { api, push } = await connectChat({ channels, answer: channelAnswers });
    fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));
    const dialog = screen.getByRole('dialog', { name: 'Create a text channel' });
    const name = within(dialog).getByRole('textbox', { name: 'Channel name' });
    expect(document.activeElement).toBe(name);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create channel' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Type a channel name.');
    fireEvent.change(name, { target: { value: '  game night  ' } });
    fireEvent.submit(name);
    await settle();
    expect(changes(api.requests)).toEqual([
      expect.objectContaining({ method: 'POST', body: { name: 'game night', kind: 'text' } }),
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    await push({
      type: 'channelCreated',
      channel: build('Channel', {
        id: 3,
        name: 'game night',
        kind: 'text',
        position: 2,
        lastMessageId: undefined,
      }),
    });
    expect(screen.getByRole('button', { name: 'game night' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('keeps the dialog open with the server’s reason when it refuses', async () => {
    const refuse = (request: Request) =>
      request.method === 'POST'
        ? { status: 400, body: { error: 'invalid_channel_name', message: '' } }
        : undefined;
    await connectChat({ channels, answer: refuse });
    fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));
    const name = screen.getByRole('textbox', { name: 'Channel name' });
    fireEvent.change(name, { target: { value: 'x'.repeat(33) } });
    fireEvent.submit(name);
    expect(screen.getByRole('alert').textContent).toBe(
      'Use at most 32 characters; this name has 33.',
    );
    fireEvent.change(name, { target: { value: 'ok' } });
    fireEvent.submit(name);
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(
      'The channel was not changed. Channel names need 1 to 32 visible characters.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows members no channel administration, in Brazilian Portuguese too', async () => {
    await connectChat({ channels, me: MEMBER, locale: 'pt-BR' });
    expect(screen.queryByRole('button', { name: 'Criar canal' })).toBeNull();
    fireEvent.contextMenu(screen.getByRole('button', { name: 'clips' }));
    const menu = screen.getByRole('menu', { name: 'Opções de #clips' });
    expect(within(menu).queryByRole('menuitem', { name: 'Renomear canal' })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: 'Apagar canal' })).toBeNull();
  });
});

describe('the channel menu for admins', () => {
  it('renames a channel from its menu', async () => {
    const { api } = await connectChat({ channels, answer: channelAnswers });
    fireEvent.click(within(channelMenu('clips')).getByRole('menuitem', { name: 'Rename channel' }));
    const dialog = screen.getByRole('dialog', { name: 'Rename #clips' });
    const name = within(dialog).getByRole('textbox', { name: 'Channel name' }) as HTMLInputElement;
    expect(name.value).toBe('clips');
    fireEvent.change(name, { target: { value: 'replays' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await settle();
    expect(changes(api.requests)).toEqual([
      expect.objectContaining({ method: 'PATCH', path: '/channels/2', body: { name: 'replays' } }),
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves a channel up or down, offering only the moves it can make', async () => {
    const { api } = await connectChat({ channels, answer: channelAnswers });
    const first = channelMenu('general');
    expect(within(first).queryByRole('menuitem', { name: 'Move up' })).toBeNull();
    fireEvent.click(within(first).getByRole('menuitem', { name: 'Move down' }));
    await settle();
    expect(changes(api.requests).map((r) => [r.path, r.body])).toEqual([
      ['/channels/1', { position: 1 }],
      ['/channels/2', { position: 0 }],
    ]);
    expect(within(channelMenu('clips')).queryByRole('menuitem', { name: 'Move down' })).toBeNull();
  });

  it('says why a move failed, stops at the first refusal and refetches the order', async () => {
    const refuse = (request: Request) =>
      request.method === 'PATCH'
        ? { status: 403, body: { error: 'forbidden', message: '' } }
        : undefined;
    const { api } = await connectChat({ channels, answer: refuse });
    const listed = () => api.requests.filter((r) => r.path === '/channels').length;
    const before = listed();
    fireEvent.click(within(channelMenu('clips')).getByRole('menuitem', { name: 'Move up' }));
    await settle();
    expect(changes(api.requests)).toHaveLength(1);
    expect(listed()).toBe(before + 1);
    const notice = screen.getByRole('alert');
    expect(notice.textContent).toBe(
      'Could not move #clips. Your role on this server does not allow that. Dismiss',
    );
    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks before deleting a channel, with Cancel focused', async () => {
    const { api, push } = await connectChat({ channels, answer: channelAnswers });
    fireEvent.click(within(channelMenu('clips')).getByRole('menuitem', { name: 'Delete channel' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete #clips?' });
    expect(dialog.textContent).toContain('Every message in #clips is deleted for everyone.');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete channel' }));
    await settle();
    expect(changes(api.requests)).toEqual([
      expect.objectContaining({ method: 'DELETE', path: '/channels/2' }),
    ]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'general' }));
    await push({ type: 'channelDeleted', channelId: 2 });
    expect(screen.queryByRole('button', { name: 'clips' })).toBeNull();
  });

  it('closes a dialog when another admin deletes its channel, or when demoted', async () => {
    const { push } = await connectChat({ channels, answer: channelAnswers });
    fireEvent.click(within(channelMenu('clips')).getByRole('menuitem', { name: 'Rename channel' }));
    await push({ type: 'channelDeleted', channelId: 2 });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.id).toBe('channels-title');
    fireEvent.click(screen.getByRole('button', { name: 'Create channel' }));
    await push({ type: 'memberUpdated', member: { ...MEMBER, role: 'member' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create channel' })).toBeNull();
    expect(document.activeElement?.id).toBe('channels-title');
    await push({ type: 'memberUpdated', member: { ...MEMBER, role: 'owner' } });
    expect(screen.getByRole('button', { name: 'Create channel' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says why a deletion failed, and keeps asking', async () => {
    const refuse = (request: Request) =>
      request.method === 'DELETE'
        ? { status: 403, body: { error: 'forbidden', message: '' } }
        : undefined;
    await connectChat({ channels, answer: refuse });
    fireEvent.click(within(channelMenu('clips')).getByRole('menuitem', { name: 'Delete channel' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete channel' }));
    });
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(
      'The channel was not changed. Your role on this server does not allow that.',
    );
  });
});
