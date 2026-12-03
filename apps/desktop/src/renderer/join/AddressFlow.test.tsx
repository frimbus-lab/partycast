import type { AccessMode } from '@partycast/protocol';
import { build } from '@partycast/testing';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AddressPreview, ServerFailure, ServerSession } from '../../shared/servers';
import type { Locale } from '../i18n/translate';
import { ORIGIN, preview, renderWith, testServices } from '../test-support/render';
import { AddressFlow } from './AddressFlow';
import type { JoinFlowEvents } from './JoinFlow';

function events() {
  return {
    joined: vi.fn<JoinFlowEvents['joined']>(),
    open: vi.fn<JoinFlowEvents['open']>(),
    leave: vi.fn<JoinFlowEvents['leave']>(),
    addServer: vi.fn<JoinFlowEvents['addServer']>(),
    forgotten: vi.fn<JoinFlowEvents['forgotten']>(() => Promise.resolve()),
  };
}

const reached = (access: AccessMode[], joined = false): AddressPreview => {
  const { origin, fingerprint, name } = preview();
  return { origin, fingerprint, name, access, joined };
};

const session = (): ServerSession => ({
  server: { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 },
  token: 't',
  expiresAt: 1,
  member: build('Member'),
  media: [],
});

function show(locale: Locale = 'en') {
  const services = testServices(locale);
  const on = events();
  renderWith(<AddressFlow on={on} />, locale, services);
  return { on, bridge: services.bridge };
}

/** Types the address and continues to the join form `access` leads to. */
async function reach(bridge: ReturnType<typeof show>['bridge'], access: AccessMode[]) {
  bridge.servers.reach.mockResolvedValue({ ok: true, value: reached(access) });
  fireEvent.change(screen.getByLabelText('Server address'), {
    target: { value: 'amigos.example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { name: 'Os Amigos' });
}

const nickname = (value: string) =>
  fireEvent.change(screen.getByLabelText('Your nickname'), { target: { value } });
const password = () => screen.getByLabelText('Server password') as HTMLInputElement;
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Join server' }));

describe('joining with a server’s address', () => {
  it('asks for an address first, and sends the fingerprint only as typed', async () => {
    const { bridge } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert').textContent).toBe('Type the server’s address first.');
    expect(bridge.servers.reach).not.toHaveBeenCalled();
    await reach(bridge, ['password']);
    expect(bridge.servers.reach).toHaveBeenCalledWith('amigos.example.com', '');
  });

  it('tells why the server could not be reached, in plain words', async () => {
    const { bridge } = show();
    const failure: ServerFailure = { reason: 'invalid_address' };
    bridge.servers.reach.mockResolvedValue({ ok: false, ...failure });
    fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'a b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/^That is not a server address/);
  });

  it('joins with the password and drops it from the form as it is sent', async () => {
    const { bridge, on } = show();
    await reach(bridge, ['invite', 'password']);
    expect(password().type).toBe('password');
    bridge.servers.joinByAddress.mockResolvedValue({ ok: true, value: session() });
    nickname('Ana');
    fireEvent.change(password(), { target: { value: 'correct horse' } });
    submit();
    expect(password().value).toBe('');
    await waitFor(() => expect(on.joined).toHaveBeenCalled());
    expect(bridge.servers.joinByAddress).toHaveBeenCalledWith(ORIGIN, 'Ana', 'correct horse');
  });

  it('needs the password where the server takes no requests', async () => {
    const { bridge } = show();
    await reach(bridge, ['password']);
    nickname('Ana');
    submit();
    expect(screen.getByRole('alert').textContent).toBe('Type the server’s password.');
    expect(document.activeElement).toBe(password());
    expect(bridge.servers.joinByAddress).not.toHaveBeenCalled();
  });

  it('asks to join with no password where requests are taken, and says what that means', async () => {
    const { bridge } = show();
    await reach(bridge, ['password', 'request']);
    expect(screen.getByText(/Leave it empty to ask to join instead/)).toBeDefined();
    expect(screen.getByText(/until a moderator approves you/)).toBeDefined();
    bridge.servers.joinByAddress.mockResolvedValue({ ok: true, value: session() });
    nickname('Ana');
    submit();
    await waitFor(() =>
      expect(bridge.servers.joinByAddress).toHaveBeenCalledWith(ORIGIN, 'Ana', null),
    );
  });

  it('offers no password field where only requests are taken', async () => {
    const { bridge } = show();
    await reach(bridge, ['request']);
    expect(screen.queryByLabelText('Server password')).toBeNull();
  });

  it.each([
    [{ reason: 'password_incorrect' }, /^That password is not right\. Check it with an admin/],
    [{ reason: 'busy', retryAfter: 2 }, /Try again in 2 seconds\.$/],
    [
      { reason: 'rate_limited', retryAfter: 600 },
      /^Too many attempts to join from your network\. Try again in 10 minutes\.$/,
    ],
    [{ reason: 'invitation_invalid' }, /^Os Amigos takes no requests to join now/],
  ] as const)('tells %o in plain words', async (failure, words) => {
    const { bridge } = show();
    await reach(bridge, ['password', 'request']);
    bridge.servers.joinByAddress.mockResolvedValue({ ok: false, ...failure });
    nickname('Ana');
    fireEvent.change(password(), { target: { value: 'wrong horse' } });
    submit();
    expect((await screen.findByRole('alert')).textContent).toMatch(words);
  });

  it('gives the password field the focus back after a wrong password', async () => {
    const { bridge } = show();
    await reach(bridge, ['password']);
    bridge.servers.joinByAddress.mockResolvedValue({ ok: false, reason: 'password_incorrect' });
    nickname('Ana');
    fireEvent.change(password(), { target: { value: 'wrong horse' } });
    submit();
    await waitFor(() => expect(document.activeElement).toBe(password()));
  });

  it('says an invitation is needed where the server takes neither', async () => {
    const { bridge, on } = show();
    await reach(bridge, ['invite']);
    expect(screen.getByText(/takes only invitations, so its address is not enough/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Use an invitation link' }));
    expect(on.addServer).toHaveBeenCalled();
  });

  it('opens a server this device has joined already', async () => {
    const { bridge, on } = show();
    bridge.servers.reach.mockResolvedValue({ ok: true, value: reached(['invite'], true) });
    fireEvent.change(screen.getByLabelText('Server address'), { target: { value: ORIGIN } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(on.open).toHaveBeenCalledExactlyOnceWith(ORIGIN));
  });

  it('speaks Brazilian Portuguese', async () => {
    show('pt-BR');
    expect(screen.getByRole('heading', { name: 'Entrar com um endereço' })).toBeDefined();
    expect(screen.getByLabelText('Impressão digital (opcional)')).toBeDefined();
  });
});
