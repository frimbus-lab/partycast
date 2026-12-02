import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FakeCapture } from '../test-support/capture';
import { StreamCheck } from './StreamCheck';

/** The picker, answering with the screen. */
function chosen() {
  const capture = new FakeCapture();
  capture.pick.mockResolvedValue({ ok: true, audio: 'none', quality: 'standard' });
  return capture;
}

describe('StreamCheck', () => {
  it('offers the screen-share presets, defaulting to 12 Mbps', () => {
    render(<StreamCheck capture={chosen()} />);
    const quality = screen.getByRole<HTMLSelectElement>('combobox', { name: /Quality/ });
    expect([...quality.options].map((option) => option.text)).toEqual([
      '8 Mbps',
      '12 Mbps',
      '20 Mbps',
    ]);
    expect(quality.value).toBe('12');
  });

  it('shows why a capture could not start and lets the user retry', async () => {
    const getDisplayMedia = vi.fn(() => Promise.reject(new Error('Permission denied')));
    vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });
    const capture = chosen();
    render(<StreamCheck capture={capture} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Permission denied');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(false);
    expect(getDisplayMedia).toHaveBeenCalledOnce();
    // The page shows the failure itself, so the picker just closes.
    await vi.waitFor(() => expect(capture.cancel).toHaveBeenCalledOnce());
    expect(capture.settled).not.toHaveBeenCalled();
  });

  it('captures nothing when no screen is chosen in the picker', async () => {
    const getDisplayMedia = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });
    const capture = new FakeCapture();
    capture.pick.mockResolvedValue({ ok: false, reason: 'cancelled' });
    const { pick } = capture;
    render(<StreamCheck capture={capture} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await vi.waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(false),
    );
    expect(pick).toHaveBeenCalledOnce();
    expect(getDisplayMedia).not.toHaveBeenCalled();
  });
});
