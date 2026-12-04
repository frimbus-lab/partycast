import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { PhraseStatus } from '../../shared/recovery-phrase';
import { phraseStatus } from '../test-support/linked';
import { renderWith, testServices } from '../test-support/render';
import { PhraseBanner } from './PhraseBanner';

async function show(status: PhraseStatus) {
  const services = testServices();
  services.bridge.recoveryPhrase.status.mockResolvedValue(status);
  renderWith(<PhraseBanner />, 'en', services);
  await waitFor(() => expect(services.bridge.recoveryPhrase.status).toHaveBeenCalled());
  return services.bridge;
}

const banner = () => screen.queryByRole('region', { name: 'Recovery phrase' });

describe('PhraseBanner', () => {
  it('stays away without a reason, or before any server is joined', async () => {
    await show(phraseStatus());
    expect(banner()).toBeNull();
    await show(phraseStatus({ nudge: 'week', servers: [] }));
    expect(banner()).toBeNull();
  });

  it('suggests a phrase quietly, and opens the secure window to make one', async () => {
    const bridge = await show(phraseStatus({ nudge: 'secondServer' }));
    expect(await screen.findByText(/You are on more than one server now./)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create a recovery phrase' }));
    expect(bridge.recoveryPhrase.create).toHaveBeenCalled();
  });

  it('goes away on Not now, even if the main process fails to note it', async () => {
    const bridge = await show(phraseStatus({ nudge: 'linkedDevice' }));
    await screen.findByText(/You linked a device./);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bridge.recoveryPhrase.dismissNudge.mockRejectedValueOnce(new Error('ipc'));
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(banner()).toBeNull();
    expect(bridge.recoveryPhrase.dismissNudge).toHaveBeenCalledWith('linkedDevice');
    await waitFor(() => expect(console.error).toHaveBeenCalled());
  });

  it('shows the next reason the main process names', async () => {
    const bridge = await show(phraseStatus({ nudge: 'moderator' }));
    await screen.findByText(/You help run a server now./);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    bridge.recoveryPhrase.status.mockResolvedValue(phraseStatus({ nudge: 'owner' }));
    act(() => bridge.changePhrase());
    expect(await screen.findByText(/You own a server./)).toBeDefined();
  });
});
