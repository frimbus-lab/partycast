import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { settle } from '../test-support/chat';
import { renderWith } from '../test-support/render';
import { BlurSetting } from './BlurSetting';

describe('the background blur setting', () => {
  it('is off by default, and turns on and off', async () => {
    const { services } = renderWith(<BlurSetting />);
    await act(() => services.settings.load());
    const blur = screen.getByRole('switch', { name: /Blur my background/ });
    expect(blur).toHaveProperty('checked', false);
    expect(blur.closest('[data-setting]')?.getAttribute('data-setting')).toBe('cameraBlur');
    fireEvent.click(blur);
    await settle();
    expect(services.settings.get().voice.cameraBlur).toBe(true);
    fireEvent.click(blur);
    await settle();
    expect(services.settings.get().voice.cameraBlur).toBe(false);
  });

  it('says so when the change is not stored', async () => {
    const { services } = renderWith(<BlurSetting />, 'pt-BR');
    await act(() => services.settings.load());
    vi.spyOn(services.settings, 'changeFrom').mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('switch', { name: /Desfocar meu fundo/ }));
    await settle();
    expect(screen.getByText('O desfoque de fundo não foi alterado. Tente de novo.')).toBeTruthy();
  });
});
