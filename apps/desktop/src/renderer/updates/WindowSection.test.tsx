import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWith } from '../test-support/render';
import { WindowSection } from './WindowSection';

describe('the Window section', () => {
  it('keeps PartyCast running in the tray by default, and can stop', async () => {
    const { services } = renderWith(<WindowSection />);
    const box = screen.getByRole('checkbox', {
      name: 'Keep PartyCast running when I close the window',
    }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(screen.getByText(/closing the window quits PartyCast/)).toBeDefined();
    fireEvent.click(box);
    await waitFor(() =>
      expect(services.bridge.settings.change).toHaveBeenCalledWith({
        window: { closeToTray: false },
      }),
    );
  });

  it('says when the change failed', async () => {
    const { services } = renderWith(<WindowSection />, 'pt-BR');
    services.bridge.settings.change.mockRejectedValue(new Error('disk full'));
    const original = console.error;
    console.error = () => undefined;
    fireEvent.click(screen.getByRole('checkbox'));
    expect(
      await screen.findByText('A configuração não foi alterada. Tente de novo.'),
    ).toBeDefined();
    console.error = original;
  });
});
