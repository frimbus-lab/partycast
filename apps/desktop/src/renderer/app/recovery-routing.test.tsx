// Recovery links reach the recover screen by handle: from the operating system at start
// or later, and pasted where invitations are, through the main process, which keeps them.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { RecoveryPreview } from '../../shared/recovery';
import { App } from '../App';
import { FINGERPRINT, ORIGIN, testServices } from '../test-support/render';

const RECOVERY_LINK = `${ORIGIN}/r/ucq2fi5euwtkpkfjvkv2zlnov4#${FINGERPRINT}`;
const PREVIEW: RecoveryPreview = {
  origin: ORIGIN,
  fingerprint: FINGERPRINT,
  name: 'Os Amigos',
  joined: false,
  pinnedFingerprint: null,
  supported: true,
};

function start() {
  const services = testServices();
  services.bridge.recovery.inspect.mockResolvedValue({ ok: true, value: PREVIEW });
  render(<App services={services} />);
  return services.bridge;
}

async function paste(link: string) {
  fireEvent.change(await screen.findByLabelText('Invitation link'), { target: { value: link } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}

describe('recovery links in the app', () => {
  it('opens the recovery link the app was started with, by its handle', async () => {
    const services = testServices();
    services.bridge.recovery.take.mockResolvedValue('handle-1');
    services.bridge.recovery.inspect.mockResolvedValue({ ok: true, value: PREVIEW });
    render(<App services={services} />);
    expect(await screen.findByText('Recover your membership of')).toBeDefined();
    expect(services.bridge.recovery.inspect).toHaveBeenCalledWith('handle-1');
  });

  it('switches to a recovery link opened later', async () => {
    const bridge = start();
    expect(await screen.findByRole('heading', { name: 'Got an invitation?' })).toBeDefined();
    act(() => bridge.deliverRecovery('handle-2'));
    expect(await screen.findByText('Recover your membership of')).toBeDefined();
    expect(bridge.recovery.inspect).toHaveBeenCalledWith('handle-2');
  });

  it('hands a pasted recovery link to the main process and works with its handle', async () => {
    const bridge = start();
    bridge.recovery.open.mockResolvedValue('handle-3');
    await paste(RECOVERY_LINK);
    expect(await screen.findByText('Recover your membership of')).toBeDefined();
    expect(bridge.recovery.open).toHaveBeenCalledWith(RECOVERY_LINK);
    expect(bridge.recovery.inspect).toHaveBeenCalledWith('handle-3');
    expect(bridge.servers.inspect).not.toHaveBeenCalled();
  });

  it('says a pasted recovery link that does not parse is incomplete', async () => {
    const bridge = start();
    await paste(`${ORIGIN}/r/short#${FINGERPRINT}`);
    expect(await screen.findByText(/This recovery link is incomplete/)).toBeDefined();
    expect(bridge.recovery.inspect).not.toHaveBeenCalled();
  });
});
