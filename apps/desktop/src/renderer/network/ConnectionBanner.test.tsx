import { CLOSE } from '@partycast/protocol';
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { connectChat, settle } from '../test-support/chat';

describe('the connection banner after a removal (chat.md §9)', () => {
  it('says the member was kicked, offers to forget the server, and stops reconnecting', async () => {
    const { socket, services } = await connectChat();
    services.bridge.servers.forget.mockResolvedValue({ ok: false, reason: 'cancelled' });
    await act(async () => socket.closeWith(CLOSE.kicked));
    expect(screen.getByText(/A moderator removed you from this server/)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Forget this server' }));
    await settle();
    expect(services.bridge.servers.forget).toHaveBeenCalledWith('https://amigos.example.com');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why forgetting failed', async () => {
    const { socket, services } = await connectChat();
    services.bridge.servers.forget.mockResolvedValue({ ok: false, reason: 'unexpected' });
    await act(async () => socket.closeWith(CLOSE.banned));
    expect(screen.getByText(/You are banned from this server/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Forget this server' }));
    await settle();
    expect(screen.getByText(/The server was not forgotten/)).toBeDefined();
  });
});
