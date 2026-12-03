import { build } from '@partycast/testing';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { RecoveryPreview } from '../../shared/recovery';
import type { Result, ServerSession } from '../../shared/servers';
import type { Locale } from '../i18n/translate';
import { FINGERPRINT, ORIGIN, renderWith, testServices } from '../test-support/render';
import { type RecoverEvents, RecoverFlow } from './RecoverFlow';

const HANDLE = 'handle-1';

function preview(overrides: Partial<RecoveryPreview> = {}): RecoveryPreview {
  return {
    origin: ORIGIN,
    fingerprint: FINGERPRINT,
    name: 'Os Amigos',
    joined: false,
    pinnedFingerprint: null,
    supported: true,
    ...overrides,
  };
}

function session(): ServerSession {
  return {
    server: { origin: ORIGIN, fingerprint: FINGERPRINT, name: 'Os Amigos', addedAt: 0 },
    token: 't',
    expiresAt: 1,
    member: build('Member', { nickname: 'Ana' }),
    media: [],
  };
}

function show(
  options: { preview?: Result<RecoveryPreview>; handle?: string | null; locale?: Locale } = {},
) {
  const services = testServices(options.locale);
  const { recovery } = services.bridge;
  recovery.inspect.mockResolvedValue(options.preview ?? { ok: true, value: preview() });
  const on = {
    joined: vi.fn<RecoverEvents['joined']>(),
    leave: vi.fn<RecoverEvents['leave']>(),
    addServer: vi.fn<RecoverEvents['addServer']>(),
    refresh: vi.fn<RecoverEvents['refresh']>(() => Promise.resolve()),
  };
  const handle = options.handle === undefined ? HANDLE : options.handle;
  renderWith(<RecoverFlow handle={handle} on={on} />, options.locale, services);
  return { on, bridge: services.bridge };
}

async function recover(label = '') {
  fireEvent.change(await screen.findByLabelText('Name this device'), { target: { value: label } });
  fireEvent.click(screen.getByRole('button', { name: 'Recover membership' }));
}

describe('RecoverFlow', () => {
  it('names the community, not the member, and says what recovering does', async () => {
    const { bridge } = show();
    expect(screen.getByRole('status').textContent).toBe('Checking the recovery link…');
    expect(await screen.findByRole('heading', { name: 'Os Amigos' })).toBeDefined();
    expect(screen.getByText('Recover your membership of')).toBeDefined();
    expect(screen.getByText(ORIGIN)).toBeDefined();
    expect(screen.getByText(FINGERPRINT)).toBeDefined();
    expect(screen.getByText(/with your nickname, role and history/)).toBeDefined();
    expect(screen.getByText(/whether your other devices are signed out/)).toBeDefined();
    expect(screen.getByText(/sent you this link because you lost your devices/)).toBeDefined();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Name this device')),
    );
    expect(bridge.recovery.inspect).toHaveBeenCalledExactlyOnceWith(HANDLE);
  });

  it('redeems with the label typed, then names the member and opens the community', async () => {
    const { bridge, on } = show();
    const value = session();
    bridge.recovery.redeem.mockResolvedValue({
      ok: true,
      value: { session: value, already: false },
    });
    await recover('Laptop');
    expect(await screen.findByRole('heading', { name: 'Welcome back, Ana' })).toBeDefined();
    expect(bridge.recovery.redeem).toHaveBeenCalledWith(HANDLE, 'Laptop');
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open Os Amigos' }));
    expect(on.joined).toHaveBeenCalledWith(value, { typedNickname: true, makeDefault: false });
  });

  it('tells a device of the member that it only signed in, and the link was not used', async () => {
    const { bridge } = show();
    bridge.recovery.redeem.mockResolvedValue({
      ok: true,
      value: { session: session(), already: true },
    });
    await recover();
    expect(
      await screen.findByRole('heading', { name: 'This device is already yours' }),
    ).toBeDefined();
    expect(screen.getByText(/The recovery link was not used\./)).toBeDefined();
  });

  it('checks the device name first, under the nickname rules', async () => {
    const { bridge } = show();
    await recover('x'.repeat(33));
    expect(
      await screen.findByText('Use at most 32 characters; this nickname has 33.'),
    ).toBeDefined();
    expect(bridge.recovery.redeem).not.toHaveBeenCalled();
  });

  it('says a declined question sent nothing, and a passing failure lets the person retry', async () => {
    const { bridge } = show();
    bridge.recovery.redeem.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
    await recover();
    expect(await screen.findByText('You did not recover. Nothing was sent.')).toBeDefined();
    bridge.recovery.redeem.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
    fireEvent.click(screen.getByRole('button', { name: 'Recover membership' }));
    expect(await screen.findByText(/Could not reach the server/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Recover membership' })).toBeDefined();
  });

  it('refuses a link that no longer works, and offers another link', async () => {
    const { bridge, on } = show();
    bridge.recovery.redeem.mockResolvedValue({ ok: false, reason: 'invitation_invalid' });
    await recover();
    expect(
      await screen.findByRole('heading', { name: 'This recovery link didn’t work' }),
    ).toBeDefined();
    expect(screen.getByRole('alert').textContent).toContain('Ask an admin of Os Amigos');
    expect(screen.queryByLabelText('Name this device')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use another link' }));
    expect(bridge.recovery.discard).toHaveBeenCalledWith(HANDLE);
    expect(on.addServer).toHaveBeenCalled();
  });

  it('offers to leave the device’s other membership, then checks the link again', async () => {
    const { bridge, on } = show({ preview: { ok: true, value: preview({ joined: true }) } });
    bridge.recovery.redeem.mockResolvedValue({ ok: false, reason: 'key_in_use' });
    bridge.servers.leave.mockResolvedValue({ ok: true, value: null });
    await recover();
    fireEvent.click(await screen.findByRole('button', { name: 'Leave Os Amigos…' }));
    await waitFor(() => expect(on.refresh).toHaveBeenCalled());
    expect(bridge.servers.leave).toHaveBeenCalledWith(ORIGIN);
    await waitFor(() => expect(bridge.recovery.inspect).toHaveBeenCalledTimes(2));
  });

  it('refuses a server that cannot take recovery links before anything is signed', async () => {
    const { bridge } = show({ preview: { ok: true, value: preview({ supported: false }) } });
    expect(await screen.findByText(/cannot take recovery links/)).toBeDefined();
    expect(bridge.recovery.redeem).not.toHaveBeenCalled();
  });

  it('refuses an address this device knows with another fingerprint', async () => {
    show({ preview: { ok: true, value: preview({ pinnedFingerprint: 'pc1-older' }) } });
    expect(
      await screen.findByText(/knows https:\/\/amigos\.example\.com with a different/),
    ).toBeDefined();
  });

  it('says a link that did not parse is incomplete, with no retry', async () => {
    const { bridge } = show({ handle: null });
    expect(await screen.findByText(/This recovery link is incomplete/)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(bridge.recovery.inspect).not.toHaveBeenCalled();
  });

  it('retries a server it could not reach', async () => {
    const { bridge } = show({ preview: { ok: false, reason: 'unreachable' } });
    bridge.recovery.inspect.mockResolvedValue({ ok: true, value: preview() });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Name this device')).toBeDefined();
  });

  it('forgets the link when the person leaves', async () => {
    const { bridge, on } = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(bridge.recovery.discard).toHaveBeenCalledWith(HANDLE);
    expect(on.leave).toHaveBeenCalled();
  });

  it('speaks Brazilian Portuguese', async () => {
    show({ locale: 'pt-BR' });
    expect(await screen.findByText('Recupere sua participação em')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Recuperar participação' })).toBeDefined();
  });
});
