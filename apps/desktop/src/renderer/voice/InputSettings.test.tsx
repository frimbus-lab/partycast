import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type InputMode } from '../../shared/settings';
import { settle } from '../test-support/chat';
import { renderWith, testServices } from '../test-support/render';
import { InputSettings } from './InputSettings';

async function inMode(inputMode: InputMode, locale: 'en' | 'pt-BR' = 'en') {
  const services = testServices(locale);
  services.bridge.settings.change({
    voice: { ...DEFAULT_SETTINGS.voice, inputMode, releaseDelay: 200 },
  });
  await services.settings.load();
  renderWith(<InputSettings />, locale, services);
  return services;
}

describe('the input mode settings', () => {
  it('set the release delay in push-to-talk, as a slider that reads its value', async () => {
    const services = await inMode('pushToTalk');
    const delay = screen.getByRole('slider', { name: 'Release delay' });
    expect(delay.getAttribute('aria-valuetext')).toBe('200 ms');
    expect(delay.getAttribute('step')).toBe('50');
    expect(delay.getAttribute('max')).toBe('2000');
    const hint = document.getElementById(delay.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toMatch(/^How long your microphone stays open/);
    fireEvent.change(delay, { target: { value: '450' } });
    await settle();
    expect(services.settings.get().voice.releaseDelay).toBe(450);
    expect(delay.getAttribute('aria-valuetext')).toBe('450 ms');
    fireEvent.change(delay, { target: { value: '0' } });
    await settle();
    expect(delay.getAttribute('aria-valuetext')).toBe('Off');
    expect(screen.getByText('Off', { selector: 'output' })).toBeTruthy();
  });

  it('name the key for muting in push-to-mute, without a release delay', async () => {
    const services = await inMode('pushToTalk');
    expect(screen.getByText('Push-to-talk key')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Push to mute/ }));
    await settle();
    expect(services.settings.get().voice.inputMode).toBe('pushToMute');
    expect(screen.getByText('Push-to-mute key')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change key' })).toBeTruthy();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('show neither key nor delay in voice activity', async () => {
    await inMode('voiceActivity');
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Change key' })).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('say when the delay was not saved', async () => {
    const services = await inMode('pushToTalk');
    vi.spyOn(services.settings, 'changeFrom').mockRejectedValue(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fireEvent.change(screen.getByRole('slider'), { target: { value: '600' } });
    await act(async () => undefined);
    expect(screen.getByRole('alert').textContent).toBe(
      'The input setting was not changed. Try again.',
    );
    expect(services.settings.get().voice.releaseDelay).toBe(200);
  });

  it('read in Brazilian Portuguese', async () => {
    await inMode('pushToTalk', 'pt-BR');
    const delay = screen.getByRole('slider', { name: 'Atraso ao soltar' });
    expect(delay.getAttribute('aria-valuetext')).toBe('200 ms');
    expect(screen.getByRole('radio', { name: /Apertar para silenciar/ })).toBeTruthy();
  });
});
