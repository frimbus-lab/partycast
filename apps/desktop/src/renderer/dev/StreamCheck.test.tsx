import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { StreamCheck } from './StreamCheck';

describe('StreamCheck', () => {
  it('offers the screen-share presets, defaulting to 12 Mbps', () => {
    render(<StreamCheck />);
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
    render(<StreamCheck />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Permission denied');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled).toBe(false);
    expect(getDisplayMedia).toHaveBeenCalledOnce();
  });
});
