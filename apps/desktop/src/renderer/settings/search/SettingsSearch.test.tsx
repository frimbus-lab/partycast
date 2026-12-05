import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type Settings } from '../../../shared/settings';
import { App } from '../../App';
import { createTranslator, type Locale } from '../../i18n/translate';
import { testServices } from '../../test-support/render';
import { FOUND_ATTRIBUTE, FOUND_MARK_MS } from './go-to-setting';

type Change = Partial<Pick<Settings, 'voice'>>;

/** The app, its settings open at My Profile, in `change`'s state. */
async function openSettings(options: { locale?: Locale; change?: Change } = {}) {
  const services = testServices(options.locale);
  services.bridge.settings.change(options.change ?? {});
  await services.settings.load();
  render(<App services={services} />);
  await screen.findByRole('heading', { level: 1 });
  act(() => services.overlays.openSettings());
  const field = screen.getByRole('combobox', {
    name: /^(Search settings|Buscar nas configurações)$/,
  });
  return { services, field };
}

const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const options = () => screen.queryAllByRole('option').map((option) => option.textContent);
const status = () =>
  screen.getAllByRole('status').find((node) => node.closest('.settings-search'))?.textContent;
const heading = () =>
  within(screen.getByRole('tabpanel')).getByRole('heading', { level: 1 }).textContent;

afterEach(() => {
  vi.useRealTimers();
});

describe('the settings search', () => {
  it('lists the settings that match, with their section, as a combobox', async () => {
    const { field } = await openSettings();
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(status()).toBe('');
    type(field, 'ptt');
    expect(options()).toEqual([
      'Input modeVoice & Video',
      'Push-to-talk keyVoice & Video',
      'Release delayVoice & Video',
    ]);
    expect(field.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: 'Settings found' });
    expect(field.getAttribute('aria-controls')).toBe(list.id);
    expect(status()).toBe('3 settings found');
    const active = () => document.getElementById(field.getAttribute('aria-activedescendant') ?? '');
    expect(active()?.textContent).toBe('Input modeVoice & Video');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(active()?.textContent).toBe('Push-to-talk keyVoice & Video');
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(active()?.textContent).toBe('Release delayVoice & Video');
    type(field, 'pttx');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(
      screen.getByText('No settings found', { selector: '.settings-search__empty' }),
    ).toBeDefined();
    expect(status()).toBe('No settings found');
    expect(field.getAttribute('aria-expanded')).toBe('false');
  });

  it('says one setting found in the singular, and finds “Áudio” for “audio” in Portuguese', async () => {
    const { field } = await openSettings({ locale: 'pt-BR' });
    type(field, 'audio');
    // Found by its extra words, “saída de áudio”.
    const speaker = createTranslator('pt-BR').t('settings.voice.speaker');
    expect(options()).toContain(`${speaker}Voz e vídeo`);
    type(field, 'idioma');
    expect(status()).toBe('1 configuração encontrada');
  });

  it('opens the section of the chosen setting, focuses it and marks it for a moment', async () => {
    const { field } = await openSettings();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    type(field, 'idioma');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(heading()).toBe('Language');
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(document.activeElement).toBe(select);
    const field2 = select.closest('[data-setting]');
    expect(field2?.hasAttribute(FOUND_ATTRIBUTE)).toBe(true);
    expect((field as HTMLInputElement).value).toBe('');
    act(() => vi.advanceTimersByTime(FOUND_MARK_MS - 1));
    expect(field2?.hasAttribute(FOUND_ATTRIBUTE)).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(field2?.hasAttribute(FOUND_ATTRIBUTE)).toBe(false);
  });

  it('chooses with the mouse, and waits for a setting that is still loading', async () => {
    const { field } = await openSettings();
    type(field, 'mic');
    const option = screen.getByRole('option', { name: /^Microphone/ });
    fireEvent.mouseDown(option);
    expect(heading()).toBe('Voice & Video');
    const picker = await screen.findByRole('combobox', { name: 'Microphone' });
    await waitFor(() => expect(document.activeElement).toBe(picker));
  });

  it('focuses what brings a setting the state hides, and says so in one line', async () => {
    const { field } = await openSettings();
    type(field, 'release delay');
    fireEvent.keyDown(field, { key: 'Enter' });
    const mode = screen.getByRole('radio', { name: /^Voice activity/ });
    expect(document.activeElement).toBe(mode);
    const note = 'The release delay is for push to talk: choose it first.';
    expect(screen.getByText(note, { selector: '.settings-search__note' })).toBeDefined();
    expect(screen.getByText(note, { selector: '[role="status"]' })).toBeDefined();
    fireEvent.click(screen.getByRole('tab', { name: 'Language' }));
    expect(screen.queryByText(note, { selector: '.settings-search__note' })).toBeNull();
  });

  it('turns to the switch of a setting it cannot change, or the tab where none brings it', async () => {
    const off = { voice: { ...DEFAULT_SETTINGS.voice, sounds: false } };
    const { field } = await openSettings({ change: off });
    type(field, 'sound volume');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByRole('switch', { name: /^Play sounds/ }));
    const volumeNote = 'Turn on the sounds to change their volume.';
    expect(screen.getByText(volumeNote, { selector: '.settings-search__note' })).toBeDefined();
    type(field, 'notifications for each');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Notifications' }));
    // The section says it too, under the note.
    const panel = within(screen.getByRole('tabpanel'));
    const none = 'Join a server to choose how it notifies you.';
    expect(panel.getByText(none, { selector: '.settings-search__note' })).toBeDefined();
  });

  it('clears the field on Escape first, and only then closes the settings', async () => {
    const { field } = await openSettings();
    type(field, 'theme');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect((field as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('dialog')).toBeDefined();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
