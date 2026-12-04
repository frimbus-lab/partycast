import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { LinkingInvite } from '../../shared/device-linking';
import { AMIGOS, GUILDA, linkingState, linkServer, NOW } from '../test-support/linked';
import { renderWith, testServices } from '../test-support/render';
import { LinkPanel } from './LinkPanel';

const INVITE: LinkingInvite = {
  relay: AMIGOS,
  link: 'partycast://amigos.example.com/link/abcdefgh#pc1-kzdvvj2umnduyauf35o36k6kw462mujv',
  code: 'ABCD-EFGH@amigos.example.com',
  expiresAt: NOW + 600,
};

function show() {
  const services = testServices();
  renderWith(<LinkPanel />, 'en', services);
  return services.bridge;
}

const start = () => fireEvent.click(screen.getByRole('button', { name: 'Link a device' }));

/** Starts a link the main process opens, and reports it waiting, as `start` does. */
async function started(bridge: ReturnType<typeof show>) {
  bridge.linking.start.mockImplementation(() => {
    bridge.changeLinking(linkingState());
    return Promise.resolve({ outcome: 'started', invite: INVITE });
  });
  start();
  await screen.findByRole('img', { name: 'QR code of the linking link' });
}

describe('LinkPanel', () => {
  it('shows the QR code and the short code, then the pairing to its end', async () => {
    const bridge = show();
    await started(bridge);
    expect(screen.getByText('Through Os Amigos')).toBeDefined();
    expect(screen.getByText('ABCD-EFGH@amigos.example.com')).toBeDefined();
    expect(screen.getByText(/^The code works until /)).toBeDefined();
    expect(screen.getByRole('status').textContent).toBe('Waiting for the new device…');
    act(() => bridge.changeLinking(linkingState({ phase: 'comparing', peer: 'Laptop' })));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('six digits');
    const servers = [
      linkServer(AMIGOS, { status: 'joined' }),
      linkServer(GUILDA, { status: 'unreachable' }),
    ];
    act(() => bridge.changeLinking(linkingState({ phase: 'done', peer: 'Laptop', servers })));
    expect(screen.getByRole('status').textContent).toBe('Laptop is linked.');
    expect(screen.getByRole('list', { name: 'Your servers' }).textContent).toContain(
      'A GuildaCould not be reached; it follows later',
    );
    bridge.linking.start.mockResolvedValue({ outcome: 'noRelay' });
    fireEvent.click(screen.getByRole('button', { name: 'Link another device' }));
    expect(await screen.findByRole('alert')).toBeDefined();
  });

  it('cancels a running pairing', async () => {
    const bridge = show();
    await started(bridge);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(bridge.linking.cancel).toHaveBeenCalled();
    act(() => bridge.changeLinking(linkingState({ phase: 'ended', end: 'cancelled' })));
    expect(screen.getByRole('status').textContent).toBe('The link was cancelled.');
  });

  it('says when no server can link devices', async () => {
    const bridge = show();
    bridge.linking.start.mockResolvedValue({ outcome: 'noRelay' });
    start();
    expect(screen.getByRole('button', { name: 'Opening a link…' })).toBeDefined();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'None of your servers can link devices right now.',
    );
  });

  it('offers to cancel another pairing that is running', async () => {
    const bridge = show();
    bridge.linking.start.mockResolvedValue({ outcome: 'busy' });
    start();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Another link is already running.',
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.linking.cancel.mockRejectedValueOnce(new Error('ipc'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(console.error).toHaveBeenCalled());
  });

  it('says when the link could not be opened', async () => {
    const bridge = show();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.linking.start.mockRejectedValue(new Error('ipc'));
    start();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The link could not be opened. Try again.',
    );
  });

  it('follows a host pairing already running, but not a guest’s or an old one', async () => {
    const bridge = show();
    act(() => bridge.changeLinking(linkingState({ role: 'guest', phase: 'enrolling' })));
    expect(screen.getByRole('button', { name: 'Link a device' })).toBeDefined();
    act(() => bridge.changeLinking(linkingState({ phase: 'ended', end: 'expired' })));
    expect(screen.getByRole('button', { name: 'Link a device' })).toBeDefined();
    act(() => bridge.changeLinking(linkingState({ phase: 'transferring', peer: 'Laptop' })));
    expect(screen.getByRole('status').textContent).toBe('Sharing your servers with Laptop…');
  });

  it('starts from the state the main process reports', async () => {
    const services = testServices();
    services.bridge.linking.state.mockResolvedValue(linkingState({ phase: 'comparing' }));
    renderWith(<LinkPanel />, 'en', services);
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeDefined();
  });

  it('logs when the state cannot be read', async () => {
    const services = testServices();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.bridge.linking.state.mockRejectedValue(new Error('ipc'));
    renderWith(<LinkPanel />, 'en', services);
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Link a device' })).toBeDefined();
  });
});
