import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { PhraseStatus } from '../../shared/recovery-phrase';
import { AMIGOS, GUILDA, NOW, phraseStatus, serverPhrase } from '../test-support/linked';
import { renderWith, testServices } from '../test-support/render';
import { PhraseGroup } from './PhraseGroup';

async function show(status: PhraseStatus, locale: 'en' | 'pt-BR' = 'en') {
  const services = testServices(locale);
  services.bridge.recoveryPhrase.status.mockResolvedValue(status);
  renderWith(<PhraseGroup />, locale, services);
  await screen.findByRole('region', {
    name: locale === 'en' ? 'Recovery phrase' : 'Frase de recuperação',
  });
  // The progress line subscribes in an effect after the section first renders, which can
  // run after the section shows: a test playing progress before then would go unheard.
  await waitFor(() => expect(services.bridge.recoveryPhrase.onProgress).toHaveBeenCalled());
  return services.bridge;
}

const buttons = () => screen.getAllByRole('button').map((button) => button.textContent);
const said = () => screen.getAllByRole('status')[0]?.textContent;
const IN_EFFECT = { state: 'inEffect' } as const;

describe('PhraseGroup', () => {
  it('offers to make a first phrase, and says what came of it', async () => {
    const bridge = await show(phraseStatus());
    expect(screen.getByText('You have no recovery phrase yet.')).toBeDefined();
    expect(buttons()).toEqual(['Create a recovery phrase', 'Recover with my phrase']);
    bridge.recoveryPhrase.create.mockResolvedValue('done');
    fireEvent.click(screen.getByRole('button', { name: 'Create a recovery phrase' }));
    expect(screen.getByRole('button', { name: 'Recover with my phrase' })).toHaveProperty(
      'disabled',
      true,
    );
    await waitFor(() => expect(said()).toContain('Your recovery phrase is made.'));
  });

  it('offers checking, replacing and removing a phrase this device keeps', async () => {
    const bridge = await show(
      phraseStatus({ kept: true, servers: [serverPhrase(AMIGOS, IN_EFFECT)] }),
    );
    expect(
      screen.getByText('You have a recovery phrase, and this device can check it.'),
    ).toBeDefined();
    expect(buttons()).toEqual(['Replace', 'Check my phrase', 'Recover with my phrase', 'Remove']);
    expect(
      within(screen.getByLabelText('The phrase on your servers')).getByText('In effect'),
    ).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(said()).toBe('Nothing was changed.'));
    expect(bridge.recoveryPhrase.create).toHaveBeenCalled();
    bridge.recoveryPhrase.check.mockResolvedValue('busy');
    fireEvent.click(screen.getByRole('button', { name: 'Check my phrase' }));
    await waitFor(() => expect(said()).toBe('The recovery phrase window is already open.'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(said()).toBe('There was nothing to do.'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.recoveryPhrase.remove.mockRejectedValue(new Error('ipc'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(said()).toBe('That did not work. Try again.'));
  });

  it('says a phrase made elsewhere cannot be checked here yet', async () => {
    await show(phraseStatus({ servers: [serverPhrase(AMIGOS, IN_EFFECT)] }));
    expect(screen.getByText(/This device cannot check it yet/)).toBeDefined();
    expect(buttons()).not.toContain('Check my phrase');
  });

  it('asks to join a server first when none can keep a phrase', async () => {
    await show(phraseStatus({ servers: [] }));
    expect(
      screen.getByText('Join a server first: your servers keep the phrase for you.'),
    ).toBeDefined();
    expect(buttons()).toEqual(['Recover with my phrase']);
    expect(screen.queryByLabelText('The phrase on your servers')).toBeNull();
  });

  it('shows a waiting change on each server, with approve and cancel', async () => {
    const waiting = (action: 'set' | 'replace' | 'remove' | 'unknown', fields = {}) =>
      ({
        state: 'waiting',
        action,
        effectiveAt: NOW,
        approvable: false,
        fromThisDevice: false,
        ...fields,
      }) as const;
    const bridge = await show(
      phraseStatus({
        servers: [
          serverPhrase(AMIGOS, waiting('set', { approvable: true })),
          serverPhrase(GUILDA, waiting('remove', { fromThisDevice: true })),
          serverPhrase({ origin: 'https://c.example.com', name: 'C' }, waiting('unknown')),
          serverPhrase({ origin: 'https://d.example.com', name: 'D' }, { state: 'unsupported' }),
        ],
      }),
    );
    const servers = screen.getByLabelText('The phrase on your servers').textContent;
    expect(servers).toMatch(
      /Os AmigosThe new phrase takes effect on .*, you can approve it from this device/,
    );
    expect(servers).toMatch(/A GuildaThe removal takes effect on .*, asked from this device/);
    expect(servers).toContain('CA change takes effect on');
    expect(servers).toContain('DNeeds a server update');
    expect(buttons()).toEqual([
      'Replace',
      'Recover with my phrase',
      'Approve from this device',
      'Cancel the pending change',
      'Remove',
    ]);
    bridge.recoveryPhrase.approve.mockResolvedValue('done');
    fireEvent.click(screen.getByRole('button', { name: 'Approve from this device' }));
    await waitFor(() => expect(said()).toBe('The new phrase is approved.'));
    bridge.recoveryPhrase.cancelPending.mockResolvedValue('cancelled');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the pending change' }));
    await waitFor(() => expect(said()).toBe('Nothing was changed.'));
  });

  it('asks to confirm or decline a change another device made', async () => {
    const pendingChange = {
      device: 'Laptop',
      removal: false,
      arrivedAt: NOW,
      trustedAt: NOW + 86_400,
    };
    const bridge = await show(
      phraseStatus({ pendingChange, servers: [serverPhrase(AMIGOS, IN_EFFECT)] }),
    );
    expect(screen.getByText(/^Laptop replaced your recovery phrase on /)).toBeDefined();
    expect(screen.getByText(/^This device accepts the change on /)).toBeDefined();
    bridge.recoveryPhrase.confirmChange.mockResolvedValue('done');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(said()).toBe('The change is confirmed on this device.'));
    bridge.recoveryPhrase.declineChange.mockResolvedValue('done');
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(said()).toContain('The change is declined.'));
  });

  it('names an unnamed device that removed the phrase', async () => {
    const pendingChange = { device: null, removal: true, arrivedAt: NOW, trustedAt: NOW };
    await show(phraseStatus({ pendingChange }));
    expect(
      screen.getByText(/^Another of your devices removed your recovery phrase on /),
    ).toBeDefined();
  });

  it('shows why the app suggests a phrase, and follows status changes', async () => {
    const bridge = await show(phraseStatus({ nudge: 'owner' }));
    expect(screen.getByText(/You own a server./)).toBeDefined();
    bridge.recoveryPhrase.status.mockResolvedValue(phraseStatus({ kept: true }));
    act(() => bridge.changePhrase());
    expect(await screen.findByText(/this device can check it/)).toBeDefined();
    expect(screen.queryByText(/You own a server./)).toBeNull();
  });

  it('follows the secure window while it is open, and keeps its results', async () => {
    const bridge = await show(phraseStatus());
    const progress = () => screen.getAllByRole('status').at(-1)?.textContent;
    act(() => bridge.progressPhrase({ flow: 'create', stage: 'open' }));
    expect(progress()).toBe('The recovery phrase window is open.');
    const committed = [
      { name: 'Os Amigos', outcome: 'set' },
      { name: 'A Guilda', outcome: 'waits' },
    ] as const;
    act(() => bridge.progressPhrase({ flow: 'create', stage: 'committed', servers: committed }));
    act(() => bridge.progressPhrase({ flow: 'create', stage: 'closed' }));
    expect(progress()).toBe(
      'Saved on your servers:Os Amigos: in effectA Guilda: waits seven days, or a second device’s approval',
    );
    act(() => bridge.progressPhrase({ flow: 'recover', stage: 'open' }));
    const recovered = [{ name: 'Os Amigos', outcome: 'notMember' }] as const;
    act(() => bridge.progressPhrase({ flow: 'recover', stage: 'recovered', servers: recovered }));
    expect(progress()).toBe(
      'The recovery phrase window is open.Recovered on your servers:Os Amigos: no member there has this phrase',
    );
  });

  it('shows nothing until the status is read, and logs when it cannot be', async () => {
    const services = testServices();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.bridge.recoveryPhrase.status.mockRejectedValue(new Error('ipc'));
    renderWith(<PhraseGroup />, 'en', services);
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('speaks Brazilian Portuguese', async () => {
    await show(phraseStatus(), 'pt-BR');
    expect(screen.getByRole('button', { name: 'Criar uma frase de recuperação' })).toBeDefined();
  });
});
