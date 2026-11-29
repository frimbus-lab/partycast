import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { settle } from '../test-support/chat';
import { renderWith } from '../test-support/render';
import { SoundSettings } from './SoundSettings';

describe('the sound settings', () => {
  it('turn the sounds off and on, and set how loud they play', async () => {
    const { services } = renderWith(<SoundSettings />);
    await act(() => services.settings.load());
    const on = screen.getByRole('checkbox', { name: /Play sounds in voice/ });
    const volume = screen.getByRole('slider', { name: 'Sound volume' });
    expect(on).toHaveProperty('checked', true);
    expect(volume.getAttribute('aria-valuetext')).toBe('50%');
    fireEvent.change(volume, { target: { value: '80' } });
    await settle();
    expect(services.settings.get().voice.soundVolume).toBe(80);
    fireEvent.click(on);
    await settle();
    expect(services.settings.get().voice.sounds).toBe(false);
    expect(volume).toHaveProperty('disabled', true);
  });
});
