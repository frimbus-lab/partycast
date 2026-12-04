import type { AccessMode, Member, Role } from '@partycast/protocol';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { type Answer, connectChat, type Request, settle } from '../test-support/chat';
import { MEMBERS, NOON, openSettings, settingsApi } from '../test-support/settings';

interface AccessServer {
  password: { set: boolean; role: Role; changedAt?: number };
  /** The refusal the next change gets, if any. */
  refuse?: { status: number; error: string } | undefined;
}

/** `GET /server/access`, and setting and removing the password, which change it. */
function accessApi(server: AccessServer) {
  const settings = settingsApi({ invitations: [], audit: [] });
  return (request: Request): Answer | undefined => {
    if (request.path === '/server/access') {
      return { status: 200, body: { password: server.password } };
    }
    if (request.path === '/server/password') {
      const { refuse } = server;
      server.refuse = undefined;
      if (refuse) {
        return { status: refuse.status, body: { error: refuse.error, message: '' } };
      }
      const role = (request.body as { role?: Role } | undefined)?.role ?? server.password.role;
      const set = request.method === 'PUT';
      server.password = { set, role, changedAt: NOON };
      return { status: 204 };
    }
    return settings(request);
  };
}

async function connect(options: { access?: AccessMode[]; server?: Partial<AccessServer> } = {}) {
  const server: AccessServer = { password: { set: false, role: 'newMember' }, ...options.server };
  const offered = { access: options.access ?? ['invite'] };
  const connected = await connectChat({ members: MEMBERS, offered, answer: accessApi(server) });
  const tab = openSettings('Server settings', 'Access');
  await settle();
  return { ...connected, server, tab };
}

const puts = (requests: readonly Request[]) => requests.filter((r) => r.method === 'PUT');
const field = (tab: HTMLElement) => within(tab).getByLabelText('New password') as HTMLInputElement;

describe('Server settings → Access', () => {
  it('says who can get in: invitations, no password, and no requests', async () => {
    const { tab } = await connect();
    const ways = within(tab).getByRole('list');
    expect(
      within(ways)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'With an invitation link: always.',
      'With the server password: off.',
      'By asking with a nickname alone: off.',
    ]);
    expect(within(tab).getByText(/Only the host turns asking to join on or off/)).toBeDefined();
    expect(within(tab).getByText('No password is set.')).toBeDefined();
    expect(within(tab).queryByRole('button', { name: 'Remove password' })).toBeNull();
  });

  it('shows requests as the server announced them, read-only', async () => {
    const { tab } = await connect({ access: ['invite', 'request'] });
    expect(within(tab).getByText(/By asking with a nickname alone: on\./)).toBeDefined();
    expect(within(tab).queryByRole('checkbox')).toBeNull();
  });

  it('checks the length first, as the server does, and sends nothing', async () => {
    const { tab, api } = await connect();
    fireEvent.change(field(tab), { target: { value: 'short' } });
    fireEvent.click(within(tab).getByRole('button', { name: 'Set password' }));
    expect(within(tab).getByRole('alert').textContent).toBe(
      'The password needs at least 8 characters.',
    );
    expect(document.activeElement).toBe(field(tab));
    fireEvent.change(field(tab), { target: { value: 'x'.repeat(129) } });
    fireEvent.click(within(tab).getByRole('button', { name: 'Set password' }));
    expect(within(tab).getByRole('alert').textContent).toBe(
      'The password can have at most 128 characters.',
    );
    expect(puts(api.requests)).toEqual([]);
  });

  it('counts characters after NFC, so a composed accent is one', async () => {
    const { tab, api } = await connect();
    fireEvent.change(field(tab), { target: { value: 'caféabc' } });
    fireEvent.click(within(tab).getByRole('button', { name: 'Set password' }));
    expect(within(tab).getByRole('alert').textContent).toBe(
      'The password needs at least 8 characters.',
    );
    expect(puts(api.requests)).toEqual([]);
  });

  it('sets it with the chosen role, forgets what was typed, and says who can get in', async () => {
    const log = vi.spyOn(console, 'log');
    const { tab, api } = await connect();
    expect(field(tab).type).toBe('password');
    fireEvent.change(field(tab), { target: { value: 'correct horse' } });
    fireEvent.click(within(tab).getByRole('radio', { name: /^Members/ }));
    fireEvent.click(within(tab).getByRole('button', { name: 'Set password' }));
    expect(field(tab).value).toBe('');
    await settle();
    expect(puts(api.requests)).toMatchObject([
      { path: '/server/password', body: { password: 'correct horse', role: 'member' } },
    ]);
    await waitFor(() =>
      expect(within(tab).getByText(/With the server password: on\./).textContent).toContain(
        'members, at once',
      ),
    );
    expect(within(tab).getByRole('status').textContent).toBe(
      'Password set. Anyone who knows it can now join Os Amigos as members, at once. Nobody who already joined is affected.',
    );
    expect(within(tab).getByRole('button', { name: 'Change password' })).toBeDefined();
    expect(JSON.stringify(log.mock.calls)).not.toContain('correct horse');
  });

  it('shows what was typed only when asked', async () => {
    const { tab } = await connect();
    const show = within(tab).getByRole('button', { name: 'Show password' });
    expect(show.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(show);
    expect(field(tab).type).toBe('text');
    expect(show.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(show);
    expect(field(tab).type).toBe('password');
  });

  it.each([
    [400, 'bad_request', 'The server did not accept that password. It needs 8 to 128 characters.'],
    [503, 'busy', 'The server is checking other passwords right now. Try again in a few seconds.'],
    [403, 'forbidden', 'The password was not set. Your role on this server does not allow that.'],
  ])('tells a %i %s refusal in plain words', async (status, error, words) => {
    const { tab, server } = await connect();
    server.refuse = { status, error };
    fireEvent.change(field(tab), { target: { value: 'correct horse' } });
    fireEvent.click(within(tab).getByRole('button', { name: 'Set password' }));
    await settle();
    expect(within(tab).getByRole('alert').textContent).toBe(words);
    expect(field(tab).value).toBe('');
  });

  it('removes it after saying who can still get in', async () => {
    const password = { set: true, role: 'newMember' as const, changedAt: NOON };
    const { tab, api } = await connect({ access: ['invite', 'request'], server: { password } });
    expect(within(tab).getByText(/^Set or changed on/)).toBeDefined();
    fireEvent.click(within(tab).getByRole('button', { name: 'Remove password' }));
    const question = screen.getByRole('alertdialog', { name: 'Remove the server password?' });
    expect(question.textContent).toContain(
      'Nobody can join with it any more. Afterwards, people can join with an invitation link, or by asking with a nickname and waiting for approval.',
    );
    fireEvent.click(within(question).getByRole('button', { name: 'Remove password' }));
    await settle();
    expect(api.requests.filter((r) => r.method === 'DELETE')).toMatchObject([
      { path: '/server/password' },
    ]);
    await waitFor(() => expect(within(tab).getByText('No password is set.')).toBeDefined());
    expect(within(tab).getByRole('status').textContent).toContain(
      'Password removed. People can now join only with an invitation link, or by asking',
    );
  });

  it('is there for admins only', async () => {
    await connectChat({
      me: { ...(MEMBERS[2] as Member), role: 'moderator' },
      members: MEMBERS,
      answer: accessApi({ password: { set: false, role: 'newMember' } }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Server options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Server settings' }));
    const settings = screen.getByRole('dialog', { name: 'Server settings' });
    expect(within(settings).queryByRole('tab', { name: 'Access' })).toBeNull();
  });
});
