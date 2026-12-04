// Linking and the recovery phrase in the app: pairing links reach the "Link to an existing
// device" screen, from the operating system at start or later; a linked or recovered
// device lands in its servers; a server a sign-out forgot stops being shown; and the
// Devices section and the phrase banner are where the person finds them.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { App } from '../App';
import { AMIGOS, GUILDA, linkingState, phraseStatus } from '../test-support/linked';
import { FINGERPRINT, testServices } from '../test-support/render';

const PAIRING_LINK = `partycast://amigos.example.com/link/abcdefgh#${FINGERPRINT}`;
const summary = (server: { origin: string; name: string }) => ({
  ...server,
  fingerprint: FINGERPRINT,
  addedAt: 0,
});

function start() {
  const services = testServices();
  render(<App services={services} />);
  return services.bridge;
}

const codeField = () => screen.findByLabelText('Code or link') as Promise<HTMLInputElement>;

describe('linking in the app', () => {
  it('opens the pairing link the app was started with', async () => {
    const services = testServices();
    services.bridge.linking.takeLink.mockResolvedValue(PAIRING_LINK);
    render(<App services={services} />);
    expect((await codeField()).value).toBe(PAIRING_LINK);
  });

  it('switches to a pairing link opened later, and goes back to the first-run screen', async () => {
    const bridge = start();
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
    act(() => bridge.deliverPairingLink(PAIRING_LINK));
    expect((await codeField()).value).toBe(PAIRING_LINK);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
  });

  it('links at first run and lands in the servers the other device shared', async () => {
    const bridge = start();
    fireEvent.click(await screen.findByRole('button', { name: 'Link to an existing device' }));
    bridge.linking.join.mockImplementation(() => {
      bridge.changeLinking(linkingState({ role: 'guest' }));
      return Promise.resolve({ outcome: 'connecting', relay: AMIGOS });
    });
    fireEvent.change(await codeField(), { target: { value: 'ABCD-EFGH@amigos.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    act(() => bridge.changeLinking(linkingState({ role: 'guest', phase: 'done' })));
    bridge.servers.list.mockResolvedValue([summary(AMIGOS), summary(GUILDA)]);
    fireEvent.click(await screen.findByRole('button', { name: 'Open PartyCast' }));
    expect(await screen.findByRole('heading', { name: 'Os Amigos', level: 1 })).toBeDefined();
    expect(screen.getByRole('button', { name: 'A Guilda' })).toBeDefined();
  });

  it('logs a pairing link it could not take', async () => {
    const services = testServices();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.bridge.linking.takeLink.mockRejectedValue(new Error('ipc'));
    render(<App services={services} />);
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
  });

  it('shows the next server when a sign-out forgot the one shown', async () => {
    const services = testServices();
    const { bridge } = services;
    bridge.servers.list.mockResolvedValue([summary(AMIGOS), summary(GUILDA)]);
    render(<App services={services} />);
    expect(await screen.findByRole('heading', { name: 'Os Amigos', level: 1 })).toBeDefined();
    bridge.servers.list.mockResolvedValue([summary(GUILDA)]);
    act(() => bridge.changeDevices());
    expect(await screen.findByRole('heading', { name: 'A Guilda', level: 1 })).toBeDefined();
  });

  it('logs a server list it could not reload after a device change', async () => {
    const bridge = start();
    await screen.findByRole('heading', { name: 'Got an invitation?' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.servers.list.mockRejectedValue(new Error('ipc'));
    act(() => bridge.changeDevices());
    await waitFor(() => expect(console.error).toHaveBeenCalled());
  });

  it('suggests a recovery phrase in a banner once a server is joined', async () => {
    const services = testServices();
    services.bridge.servers.list.mockResolvedValue([summary(AMIGOS)]);
    services.bridge.recoveryPhrase.status.mockResolvedValue(phraseStatus({ nudge: 'week' }));
    render(<App services={services} />);
    expect(await screen.findByRole('region', { name: 'Recovery phrase' })).toBeDefined();
  });

  it('opens User Settings at Devices, with Advanced → Identity → Recovery phrase', async () => {
    const services = testServices();
    render(<App services={services} />);
    fireEvent.click(await screen.findByRole('button', { name: 'User Settings' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Devices' }));
    expect(await screen.findByRole('list', { name: 'Devices' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Link a device' })).toBeDefined();
    fireEvent.click(screen.getByRole('tab', { name: 'Advanced' }));
    expect(await screen.findByRole('region', { name: 'Recovery phrase' })).toBeDefined();
  });
});
