import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { InvitationStatus, SiblingNotice } from '../../shared/sibling-sync';
import { AMIGOS, GUILDA, NOW } from '../test-support/linked';
import { renderWith, testServices } from '../test-support/render';
import { Notices } from './Notices';

const invitation = (status: InvitationStatus, device: string | null = 'Laptop'): SiblingNotice => ({
  kind: 'invitation',
  ref: `inv-${status}`,
  server: GUILDA,
  device,
  status,
  expiresAt: NOW,
});

function show(notices: readonly SiblingNotice[]) {
  const services = testServices();
  renderWith(<Notices notices={notices} />, 'en', services);
  return services.bridge;
}

const item = (text: RegExp) => screen.getByText(text).closest('li') as HTMLElement;

describe('Notices', () => {
  it('shows nothing when nothing waits', () => {
    show([]);
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('says why a server a linked device joined is not joined here, and tries again', async () => {
    const bridge = show([invitation('unreachable')]);
    expect(screen.getByRole('heading', { name: 'Waiting on this device' })).toBeDefined();
    const notice = within(item(/Laptop joined A Guilda/));
    expect(notice.getByRole('status').textContent).toBe(
      'A Guilda could not be reached. PartyCast tries again by itself.',
    );
    bridge.devices.retryNotice.mockResolvedValueOnce('keyInUse');
    fireEvent.click(notice.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(notice.getByRole('status').textContent).toContain('another membership'),
    );
    expect(bridge.devices.retryNotice).toHaveBeenCalledWith('inv-unreachable');
    bridge.devices.retryNotice.mockResolvedValueOnce('joined');
    fireEvent.click(notice.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(notice.getByRole('status').textContent).toBe('Joined A Guilda.'));
    expect(notice.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says when a retry found nothing, or failed', async () => {
    const bridge = show([invitation('unsupported', null)]);
    const notice = within(item(/Another of your devices joined A Guilda/));
    expect(notice.getByRole('status').textContent).toBe(
      'A Guilda runs an older PartyCast. Ask its host to update it.',
    );
    fireEvent.click(notice.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(notice.getByRole('status').textContent).toBe('That device is no longer in the list.'),
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.devices.retryNotice.mockRejectedValueOnce(new Error('ipc'));
    fireEvent.click(notice.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(notice.getByRole('status').textContent).toBe('A Guilda refused the invitation.'),
    );
  });

  it('offers no retry for an invitation that ran out', () => {
    show([invitation('expired')]);
    const notice = within(item(/Laptop joined A Guilda/));
    expect(notice.getByRole('status').textContent).toContain('The invitation ran out.');
    expect(notice.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('dismisses a notice at once, even when the main process fails to forget it', async () => {
    const left: SiblingNotice = {
      kind: 'left',
      ref: 'left-1',
      server: AMIGOS,
      device: 'Laptop',
      at: NOW,
    };
    const bridge = show([left, invitation('pinConflict')]);
    expect(
      screen.getByText('Laptop left Os Amigos. This device is still a member there.'),
    ).toBeDefined();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.devices.dismissNotice.mockRejectedValueOnce(new Error('ipc'));
    fireEvent.click(within(item(/Laptop left/)).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Laptop left/)).toBeNull();
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(bridge.devices.dismissNotice).toHaveBeenLastCalledWith('inv-pinConflict');
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('says how many messages for a device wait, with no dismiss', () => {
    show([
      { kind: 'undelivered', device: 'Laptop', messages: 1 },
      { kind: 'undelivered', device: null, messages: 3 },
    ]);
    expect(screen.getByText(/^1 update for Laptop is waiting/)).toBeDefined();
    expect(screen.getByText(/^3 updates for Another of your devices are waiting/)).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
