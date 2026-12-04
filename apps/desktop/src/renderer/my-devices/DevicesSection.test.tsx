import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { LinkedDevice } from '../../shared/linked-devices';
import { AMIGOS, DAY, GUILDA, linkedDevice, NOW, onServer } from '../test-support/linked';
import { renderWith, testServices } from '../test-support/render';
import { DevicesSection } from './DevicesSection';

const THIS = linkedDevice('this', {
  current: true,
  label: 'Desktop',
  linkedAt: NOW - 30 * DAY,
  lastActiveAt: NOW,
  servers: [onServer(AMIGOS), onServer(GUILDA)],
});
const LAPTOP = linkedDevice('laptop', {
  label: 'Laptop',
  linkedAt: NOW - 10 * DAY,
  linkedBy: 'this',
  lastActiveAt: NOW - 2 * DAY,
});

async function show(
  devices: readonly LinkedDevice[] = [THIS, LAPTOP],
  locale: 'en' | 'pt-BR' = 'en',
) {
  const services = testServices(locale);
  services.bridge.devices.list.mockResolvedValue({ devices });
  renderWith(<DevicesSection />, locale, services);
  await screen.findByRole('list', { name: locale === 'en' ? 'Devices' : 'Dispositivos' });
  return services.bridge;
}

const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
const status = () =>
  screen
    .getAllByRole('status')
    .map((element) => element.textContent)
    .join('|');

describe('DevicesSection', () => {
  it('lists this device first and each linked one, with when and where', async () => {
    await show();
    const desktop = within(row('Desktop'));
    expect(desktop.getByText('(this device)')).toBeDefined();
    expect(desktop.getByText(/Active today/)).toBeDefined();
    expect(desktop.getByText('A Guilda')).toBeDefined();
    expect(
      desktop.getByText(
        'This is your only device on A Guilda, so it cannot be signed out there. Leave the server instead.',
      ),
    ).toBeDefined();
    const laptop = within(row('Laptop'));
    expect(laptop.getByText(/Linked on .* by Desktop · Active 2 days ago/)).toBeDefined();
    expect(laptop.getByRole('button', { name: 'Sign out Laptop' })).toBeDefined();
  });

  it('offers no sign out to the only device, and says it in Portuguese', async () => {
    await show([{ ...THIS, label: null }], 'pt-BR');
    expect(screen.getByText('Este dispositivo')).toBeDefined();
    expect(screen.queryByRole('button', { name: /Desconectar/ })).toBeNull();
    expect(screen.queryByText(/único dispositivo/)).toBeNull();
  });

  it('says the list did not load, and loads it again', async () => {
    const services = testServices();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.bridge.devices.list.mockRejectedValueOnce(new Error('ipc'));
    services.bridge.devices.notices.mockRejectedValueOnce(new Error('ipc'));
    renderWith(<DevicesSection />, 'en', services);
    expect(screen.getByRole('status').textContent).toBe('Loading your devices…');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Your devices could not be loaded.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('This device')).toBeDefined();
  });

  it('loads the list again when the main process says it changed', async () => {
    const bridge = await show();
    bridge.devices.list.mockResolvedValue({ devices: [THIS] });
    act(() => bridge.changeDevices());
    await waitFor(() => expect(screen.queryByText('Laptop')).toBeNull());
  });

  it('signs out a linked device, and offers the devices it linked', async () => {
    const tablet = linkedDevice('tablet', { label: 'Tablet', linkedBy: 'laptop' });
    const bridge = await show([THIS, LAPTOP, tablet]);
    bridge.devices.revoke.mockResolvedValue({
      outcome: 'done',
      servers: [{ ...AMIGOS, outcome: 'done' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out Laptop' }));
    const asking = screen.getByRole('button', { name: 'Sign out Laptop' }) as HTMLButtonElement;
    expect([asking.textContent, asking.disabled]).toEqual(['Asking…', true]);
    await waitFor(() => expect(status()).toContain('Laptop is signed out of every server.'));
    expect(bridge.devices.revoke).toHaveBeenCalledWith('laptop');
    expect(screen.getByText('Laptop had linked Tablet. Sign them out too?')).toBeDefined();
    bridge.devices.revoke.mockResolvedValue({ outcome: 'declined' });
    const offers = screen.getAllByRole('button', { name: 'Sign out Tablet' });
    fireEvent.click(offers.at(-1) as HTMLElement);
    await waitFor(() => expect(status()).toContain('Nothing was changed.'));
    expect(bridge.devices.revoke).toHaveBeenLastCalledWith('tablet');
  });

  it('signs out this device through signOut', async () => {
    const bridge = await show([THIS, { ...LAPTOP, servers: [onServer(AMIGOS), onServer(GUILDA)] }]);
    bridge.devices.signOut.mockResolvedValue({ outcome: 'done', servers: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out this device' }));
    await waitFor(() => expect(status()).toContain('This device is signed out of its servers.'));
    expect(bridge.devices.revoke).not.toHaveBeenCalled();
  });

  it('says when an action failed', async () => {
    const bridge = await show();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.devices.revoke.mockRejectedValue(new Error('ipc'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out Laptop' }));
    await waitFor(() => expect(status()).toContain('That did not work. Try again.'));
  });

  it('renames a device under the nickname rules', async () => {
    const bridge = await show();
    bridge.devices.rename.mockResolvedValue({
      outcome: 'done',
      servers: [{ ...AMIGOS, outcome: 'done' }],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Rename Laptop' }));
    const form = screen.getByRole('form', { name: 'Rename Laptop' });
    const field = within(form).getByLabelText('Device name');
    expect((field as HTMLInputElement).value).toBe('Laptop');
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(within(form).getByRole('alert').textContent).toBe('Type a name.');
    fireEvent.change(field, { target: { value: 'x'.repeat(40) } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(within(form).getByRole('alert').textContent).toBe(
      'Use at most 32 characters; this name has 40.',
    );
    fireEvent.change(field, { target: { value: ' Old laptop ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(status()).toContain('Renamed Laptop on every server.'));
    expect(bridge.devices.rename).toHaveBeenCalledWith('laptop', 'Old laptop');
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('closes the rename form on Cancel without asking', async () => {
    const bridge = await show();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Desktop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form')).toBeNull();
    expect(bridge.devices.rename).not.toHaveBeenCalled();
  });

  it('invites the other devices to a server not told yet', async () => {
    const told = linkedDevice('laptop', {
      label: 'Laptop',
      servers: [onServer(AMIGOS), onServer(GUILDA, { standing: 'notTold' })],
    });
    const bridge = await show([THIS, told]);
    const invite = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Invite to A Guilda' }));
    const said = () => within(row('Laptop')).getAllByRole('status').at(-1)?.textContent;
    bridge.devices.shareServer.mockResolvedValueOnce('shared');
    invite();
    await waitFor(() => expect(said()).toContain('Invitations sent.'));
    expect(bridge.devices.shareServer).toHaveBeenCalledWith(GUILDA.origin);
    bridge.devices.shareServer.mockResolvedValueOnce('declined');
    invite();
    await waitFor(() => expect(said()).toBe('No invitation was sent.'));
    invite();
    await waitFor(() =>
      expect(said()).toBe('None of your devices needs an invitation to A Guilda.'),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.devices.shareServer.mockRejectedValueOnce(new Error('ipc'));
    invite();
    await waitFor(() => expect(said()).toBe('That did not work. Try again.'));
  });

  it('starts the rename of an unnamed device from an empty field', async () => {
    await show([THIS, { ...LAPTOP, label: null }]);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Unnamed device' }));
    expect((screen.getByLabelText('Device name') as HTMLInputElement).value).toBe('');
  });
});
