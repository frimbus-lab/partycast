import { build } from '@partycast/testing';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Result, ServerSession } from '../../shared/servers';
import type { Locale } from '../i18n/translate';
import { LINK, ORIGIN, preview, renderWith, testServices } from '../test-support/render';
import { JoinFlow, type JoinFlowEvents } from './JoinFlow';

function events() {
  return {
    joined: vi.fn<JoinFlowEvents['joined']>(),
    open: vi.fn<JoinFlowEvents['open']>(),
    leave: vi.fn<JoinFlowEvents['leave']>(),
    addServer: vi.fn<JoinFlowEvents['addServer']>(),
    forgotten: vi.fn<JoinFlowEvents['forgotten']>(() => Promise.resolve()),
  };
}

function session(): ServerSession {
  return {
    server: { origin: ORIGIN, fingerprint: 'pc1-x', name: 'Os Amigos', addedAt: 0 },
    token: 't',
    expiresAt: 1,
    member: build('Member'),
    media: [],
  };
}

function show(locale: Locale = 'en') {
  const services = testServices(locale);
  services.bridge.servers.inspect.mockResolvedValue({ ok: true, value: preview() });
  const on = events();
  renderWith(<JoinFlow link={LINK} known={KNOWN} on={on} />, locale, services);
  return { on, bridge: services.bridge };
}

/** This device joined Os Amigos before its key changed. */
const KNOWN = [{ origin: ORIGIN, fingerprint: 'pc1-older', name: 'Os Amigos', addedAt: 0 }];

const labels = {
  en: { nickname: 'Your nickname', join: 'Join server' },
  'pt-BR': { nickname: 'Seu apelido', join: 'Entrar no servidor' },
} as const;

async function join(locale: Locale, nickname: string) {
  fireEvent.change(await screen.findByLabelText(labels[locale].nickname), {
    target: { value: nickname },
  });
  fireEvent.click(screen.getByRole('button', { name: labels[locale].join }));
}

describe('JoinFlow', () => {
  it('shows the community, its origin and fingerprint, and asks only for a nickname', async () => {
    const { bridge } = show();
    expect(screen.getByRole('status').textContent).toBe('Checking the invitation…');
    expect(await screen.findByRole('heading', { name: 'Os Amigos' })).toBeDefined();
    expect(screen.getByText(ORIGIN)).toBeDefined();
    expect(screen.getByText(preview().fingerprint)).toBeDefined();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Your nickname')),
    );
    expect(bridge.servers.inspect).toHaveBeenCalledExactlyOnceWith(LINK);
  });

  it('joins with the trimmed nickname and hands the session on', async () => {
    const { on, bridge } = show();
    const value = session();
    bridge.servers.join.mockResolvedValue({ ok: true, value });
    await join('en', '  Ana ');
    await waitFor(() =>
      expect(on.joined).toHaveBeenCalledWith(value, { typedNickname: true, makeDefault: false }),
    );
    expect(bridge.servers.join).toHaveBeenCalledWith(LINK, 'Ana');
  });

  it.each([
    ['en', '   ', 'Type a nickname. You have no default nickname to use instead.'],
    ['en', 'x'.repeat(33), 'Use at most 32 characters; this nickname has 33.'],
    [
      'pt-BR',
      `A${String.fromCodePoint(0x200b)}na`,
      'Remova os caracteres invisíveis ou de controle do apelido.',
    ],
    ['pt-BR', String.fromCodePoint(0x200d), 'Use pelo menos um caractere visível.'],
  ] as const)(
    'checks the nickname before sending it (%s: %j)',
    async (locale, nickname, message) => {
      const { bridge } = show(locale);
      await join(locale, nickname);
      expect((await screen.findByRole('alert')).textContent).toBe(message);
      expect(screen.getByLabelText(labels[locale].nickname).getAttribute('aria-invalid')).toBe(
        'true',
      );
      expect(bridge.servers.join).not.toHaveBeenCalled();
    },
  );

  it('takes a cancelled confirmation calmly and lets the user try again', async () => {
    const { bridge, on } = show();
    bridge.servers.join.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
    await join('en', 'Ana');
    expect((await screen.findByRole('status')).textContent).toBe(
      'Joining cancelled. Join whenever you’re ready.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    bridge.servers.join.mockResolvedValueOnce({ ok: true, value: session() });
    fireEvent.click(screen.getByRole('button', { name: 'Join server' }));
    await waitFor(() => expect(on.joined).toHaveBeenCalled());
  });

  it.each<[Locale, Result<ServerSession>, string]>([
    [
      'en',
      { ok: false, reason: 'invitation_invalid' },
      'This invitation has expired, been revoked or been used up. Ask the host for a new one.',
    ],
    [
      'pt-BR',
      { ok: false, reason: 'rate_limited' },
      'Muitas tentativas em pouco tempo. Espere um minuto e tente de novo.',
    ],
    [
      'en',
      { ok: false, reason: 'incompatible', update: 'server' },
      'This server runs a PartyCast version too old for this app. Ask the host to update the server.',
    ],
    [
      'pt-BR',
      { ok: false, reason: 'incompatible', update: 'app' },
      'Este servidor precisa de uma versão mais nova do PartyCast. Atualize o app e tente de novo.',
    ],
    [
      'en',
      { ok: false, reason: 'fingerprint_mismatch' },
      'The server’s identity does not match the invitation, so PartyCast did not sign in. Ask the host for a new link before trying again.',
    ],
  ])('explains a failed join in %s', async (locale, result, message) => {
    const { bridge } = show(locale);
    bridge.servers.join.mockResolvedValue(result);
    await join(locale, 'Ana');
    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });

  it('shows a refused nickname at the field', async () => {
    const { bridge } = show();
    bridge.servers.join.mockResolvedValue({ ok: false, reason: 'invalid_nickname' });
    await join('en', 'Ana');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The server did not accept that nickname. Pick another one.',
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Join server' }).disabled).toBe(
      false,
    );
  });

  it('keeps the form open to pick another nickname when one on the server matches', async () => {
    const { bridge } = show();
    let refuse: (result: Result<ServerSession>) => void = () => undefined;
    bridge.servers.join.mockReturnValue(new Promise((resolve) => (refuse = resolve)));
    await join('en', 'Ana');
    const field = screen.getByRole('textbox', { name: /nickname/i });
    expect(field).toHaveProperty('disabled', true);
    // A browser takes focus from a field once it is disabled.
    field.blur();
    await act(async () => refuse({ ok: false, reason: 'nickname_taken' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Someone on this server already uses that nickname. Pick another one.',
    );
    expect(document.activeElement).toBe(field);
  });

  it('reads a rejected bridge call as unexpected', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { bridge } = show();
    bridge.servers.join.mockRejectedValue(new Error('IPC closed'));
    await join('en', 'Ana');
    expect((await screen.findByRole('alert')).textContent).toMatch(/does not understand/);
  });

  it('checks the link again when the join hits a pin conflict', async () => {
    const { bridge } = show();
    bridge.servers.join.mockResolvedValue({ ok: false, reason: 'pin_conflict' });
    bridge.servers.inspect.mockResolvedValue({
      ok: true,
      value: preview({ pinnedFingerprint: 'pc1-older' }),
    });
    await join('en', 'Ana');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This server’s identity has changed',
    );
  });

  it('opens a server this device has already joined', async () => {
    const services = testServices();
    services.bridge.servers.inspect.mockResolvedValue({
      ok: true,
      value: preview({ joined: true, pinnedFingerprint: preview().fingerprint }),
    });
    const on = events();
    renderWith(<JoinFlow link={LINK} known={KNOWN} on={on} />, 'en', services);
    await waitFor(() => expect(on.open).toHaveBeenCalledWith(ORIGIN));
    expect(screen.getByRole('status').textContent).toBe('Opening Os Amigos…');
  });

  it.each([
    ['en', 'This invitation didn’t work', 'Try again'],
    ['pt-BR', 'Este convite não funcionou', 'Tentar de novo'],
  ] as const)(
    'explains an invitation that cannot be checked, in %s',
    async (locale, title, retry) => {
      const services = testServices(locale);
      services.bridge.servers.inspect.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
      const on = events();
      renderWith(<JoinFlow link={LINK} known={KNOWN} on={on} />, locale, services);
      expect(await screen.findByRole('heading', { name: title })).toBeDefined();
      services.bridge.servers.inspect.mockResolvedValueOnce({ ok: true, value: preview() });
      fireEvent.click(screen.getByRole('button', { name: retry }));
      expect(await screen.findByRole('heading', { name: 'Os Amigos' })).toBeDefined();
    },
  );

  it('offers only another link for a malformed one, and a way out', async () => {
    const services = testServices();
    services.bridge.servers.inspect.mockResolvedValue({ ok: false, reason: 'invalid_link' });
    const on = events();
    renderWith(<JoinFlow link="nope" known={KNOWN} on={on} />, 'en', services);
    fireEvent.click(await screen.findByRole('button', { name: 'Use another link' }));
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(on.addServer).toHaveBeenCalled();
    expect(on.leave).toHaveBeenCalled();
  });
});

describe('pin conflicts', () => {
  function conflict(locale: Locale = 'en') {
    const services = testServices(locale);
    services.bridge.servers.inspect.mockResolvedValue({
      ok: true,
      value: preview({ name: 'Free Prizes', pinnedFingerprint: 'pc1-older' }),
    });
    const on = events();
    renderWith(<JoinFlow link={LINK} known={KNOWN} on={on} />, locale, services);
    return { on, bridge: services.bridge };
  }

  it('is headed with the joined name, focused and announced, with the new name marked unverified', async () => {
    conflict();
    const heading = await screen.findByRole('heading', { name: 'Os Amigos', level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole('alert').textContent).toBe('This server’s identity has changed');
    expect(screen.getByRole('region', { name: 'Os Amigos' }).getAttribute('aria-describedby')).toBe(
      'conflict-title',
    );
    expect(screen.getByText('pc1-older')).toBeDefined();
    expect(screen.getByText(preview().fingerprint)).toBeDefined();
    const untrusted = screen.getByText('Name it gives now (not verified)');
    expect(untrusted.nextElementSibling?.textContent).toBe('Free Prizes');
    expect(screen.queryByRole('heading', { name: 'Free Prizes' })).toBeNull();
    expect(screen.queryByLabelText('Your nickname')).toBeNull();
  });

  it('offers keeping the joined server first, and forgetting second', async () => {
    const { on } = conflict();
    await screen.findByRole('button', { name: 'Keep using Os Amigos' });
    const [keep, forget] = screen.getAllByRole('button').filter((b) => b.closest('.conflict'));
    expect(keep?.textContent).toBe('Keep using Os Amigos');
    expect(keep?.className).toContain('button--primary');
    expect(forget?.textContent).toBe('Forget server');
    expect(forget?.className).not.toContain('button--primary');
    fireEvent.click(keep as HTMLElement);
    expect(on.open).toHaveBeenCalledWith(ORIGIN);
  });

  it('forgets the server after the native confirmation, then checks the link again', async () => {
    const { on, bridge } = conflict();
    bridge.servers.forget.mockResolvedValue({ ok: true, value: null });
    fireEvent.click(await screen.findByRole('button', { name: 'Forget server' }));
    bridge.servers.inspect.mockResolvedValue({ ok: true, value: preview() });
    expect(await screen.findByLabelText('Your nickname')).toBeDefined();
    expect(bridge.servers.forget).toHaveBeenCalledWith(ORIGIN);
    expect(on.forgotten).toHaveBeenCalled();
  });

  it.each([
    ['en', 'Forget server', { ok: false, reason: 'cancelled' }, 'The server was not forgotten.'],
    [
      'pt-BR',
      'Esquecer servidor',
      { ok: false, reason: 'unexpected' },
      'O servidor respondeu de um jeito que o PartyCast não entende. Tente de novo; se continuar, peça a quem hospeda para atualizar o servidor.',
    ],
  ] as const)(
    'says when forgetting did not happen (%s)',
    async (locale, button, result, message) => {
      const { bridge, on } = conflict(locale);
      bridge.servers.forget.mockResolvedValue(result);
      fireEvent.click(await screen.findByRole('button', { name: button }));
      expect(await screen.findByText(message)).toBeDefined();
      expect(on.forgotten).not.toHaveBeenCalled();
    },
  );

  it('speaks Brazilian Portuguese', async () => {
    conflict('pt-BR');
    expect(await screen.findByRole('button', { name: 'Continuar usando Os Amigos' })).toBeDefined();
    expect(screen.getByRole('alert').textContent).toBe('A identidade deste servidor mudou');
  });
});
