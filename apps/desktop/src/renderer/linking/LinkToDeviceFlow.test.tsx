import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { LinkingJoin } from '../../shared/device-linking';
import { AMIGOS, GUILDA, linkingState, linkServer } from '../test-support/linked';
import { renderWith, testServices } from '../test-support/render';
import { LinkToDeviceFlow } from './LinkToDeviceFlow';

const CODE = 'ABCD-EFGH@amigos.example.com';

function show(code: string | null = null, locale: 'en' | 'pt-BR' = 'en') {
  const services = testServices(locale);
  const on = { done: vi.fn(), back: vi.fn() };
  renderWith(<LinkToDeviceFlow code={code} on={on} />, locale, services);
  return { bridge: services.bridge, on };
}

const connect = () => fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** Joins as the main process would: the pairing begins before `join` resolves. */
function joins(bridge: ReturnType<typeof show>['bridge']) {
  bridge.linking.join.mockImplementation(() => {
    bridge.changeLinking(linkingState({ role: 'guest' }));
    return Promise.resolve({ outcome: 'connecting', relay: AMIGOS });
  });
}

describe('LinkToDeviceFlow', () => {
  it('connects with a typed code and a name, then follows the pairing into the app', async () => {
    const { bridge, on } = show();
    expect(document.activeElement).toBe(screen.getByLabelText('Code or link'));
    joins(bridge);
    type('Code or link', ` ${CODE} `);
    type('Name this device', ' Laptop ');
    connect();
    expect(await screen.findByRole('heading', { name: 'Os Amigos' })).toBeDefined();
    expect(bridge.linking.join).toHaveBeenCalledWith(CODE, 'Laptop');
    expect(screen.getByRole('status').textContent).toBe('Connecting to your other device…');
    const servers = [linkServer(AMIGOS, { status: 'joined' })];
    act(() =>
      bridge.changeLinking(
        linkingState({ role: 'guest', phase: 'done', peer: 'Desktop', servers }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open PartyCast' }));
    expect(on.done).toHaveBeenCalled();
  });

  it('starts from a pairing link the app was opened with', () => {
    show('partycast://amigos.example.com/link/abcdefgh');
    expect((screen.getByLabelText('Code or link') as HTMLInputElement).value).toBe(
      'partycast://amigos.example.com/link/abcdefgh',
    );
  });

  it('asks for a code, and checks the name, before connecting', () => {
    const { bridge, on } = show();
    connect();
    expect(screen.getByRole('alert').textContent).toBe('Type the code or paste the link.');
    type('Code or link', CODE);
    type('Name this device', 'x'.repeat(40));
    connect();
    expect(screen.getByRole('alert').textContent).toContain('Use at most 32 characters');
    expect(bridge.linking.join).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(on.back).toHaveBeenCalled();
  });

  it.each<[Exclude<LinkingJoin['outcome'], 'connecting'>, string, string]>([
    ['invalidCode', 'alert', 'That is not a linking code or link.'],
    ['invalidLabel', 'alert', 'That name cannot be used.'],
    ['cancelled', 'status', 'You did not connect. Nothing was sent.'],
    ['unreachable', 'alert', 'could not be reached'],
    ['unsupported', 'alert', 'cannot link devices'],
    ['relayMismatch', 'alert', 'does not match the link'],
    ['busy', 'alert', 'Another link is already running.'],
  ])('says %s in plain words', async (outcome, role, words) => {
    const { bridge } = show(CODE);
    bridge.linking.join.mockResolvedValue({ outcome } as LinkingJoin);
    connect();
    expect(screen.getByRole('button', { name: 'Connecting…' })).toBeDefined();
    expect((await screen.findByRole(role)).textContent).toContain(words);
  });

  it('says when it could not connect at all', async () => {
    const { bridge } = show(CODE);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.linking.join.mockRejectedValue(new Error('ipc'));
    connect();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'PartyCast could not connect. Try again.',
    );
  });

  it('tries again a server where this device has another membership', async () => {
    const { bridge } = show(CODE);
    joins(bridge);
    connect();
    await screen.findByRole('heading', { name: 'Os Amigos' });
    const servers = [
      linkServer(AMIGOS, { status: 'joined' }),
      linkServer(GUILDA, { status: 'keyInUse' }),
    ];
    act(() => bridge.changeLinking(linkingState({ role: 'guest', phase: 'enrolling', servers })));
    expect(screen.getByText(/already has another membership in A Guilda/)).toBeDefined();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.linking.retry.mockRejectedValueOnce(new Error('ipc'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(bridge.linking.retry).toHaveBeenCalledWith(GUILDA.origin);
    await waitFor(() => expect(console.error).toHaveBeenCalled());
  });

  it('cancels, then starts again or goes back', async () => {
    const { bridge, on } = show(CODE);
    joins(bridge);
    connect();
    await screen.findByRole('heading', { name: 'Os Amigos' });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.linking.cancel.mockRejectedValueOnce(new Error('ipc'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(bridge.linking.cancel).toHaveBeenCalled();
    act(() =>
      bridge.changeLinking(linkingState({ role: 'guest', phase: 'ended', end: 'expired' })),
    );
    expect(screen.getByRole('status').textContent).toContain('The code ran out');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(on.back).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByLabelText('Code or link')).toBeDefined();
  });

  it('speaks Brazilian Portuguese', () => {
    show(null, 'pt-BR');
    expect(screen.getByRole('heading', { name: 'Use seus servidores aqui' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Conectar' })).toBeDefined();
  });
});
