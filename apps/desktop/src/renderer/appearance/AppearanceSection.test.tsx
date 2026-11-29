import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DEFAULT_APPEARANCE } from '../../shared/settings';
import { BASE_THEMES } from '../../shared/themes/builtin-files';
import { App } from '../App';
import type { Locale } from '../i18n/translate';
import { testServices } from '../test-support/render';
import { replacingRemoved } from './AppearanceSection';
import { AppearanceClient } from './appearance-client';

async function openAppearance(locale: Locale = 'en') {
  const services = testServices(locale);
  render(<App services={services} />);
  await screen.findByRole('heading', { level: 1 });
  act(() => services.overlays.openSettings('appearance'));
  return { services, bridge: services.bridge };
}

const appearanceOf = (bridge: Awaited<ReturnType<typeof openAppearance>>['bridge']) =>
  bridge.settings.change.mock.calls.at(-1)?.[0].appearance;

describe('Appearance', () => {
  it('shows every theme with a preview, and applies the one picked at once', async () => {
    const { bridge } = await openAppearance();
    const picker = screen.getByRole('group', { name: 'Theme' });
    expect(within(picker).getAllByRole('radio').length).toBeGreaterThanOrEqual(13);
    expect(within(picker).getByRole('radio', { name: 'PartyCast Classic' })).toHaveProperty(
      'checked',
      true,
    );
    fireEvent.click(within(picker).getByRole('radio', { name: 'Nord' }));
    await waitFor(() => expect(appearanceOf(bridge)?.theme).toBe('nord'));
    await waitFor(() =>
      expect(document.documentElement.style.getPropertyValue('--color-night')).toBe('#242933'),
    );
    expect(bridge.window.setChrome).toHaveBeenLastCalledWith({
      background: '#242933',
      titleBar: '#242933',
      symbol: '#eceff4',
    });
  });

  it('follows the system with a dark and a light theme of their own', async () => {
    const { bridge } = await openAppearance();
    fireEvent.click(screen.getByRole('switch', { name: 'Match the system’s light or dark mode' }));
    await waitFor(() => expect(appearanceOf(bridge)?.followSystem).toBe(true));
    const light = screen.getByRole('group', { name: 'Light theme' });
    expect(within(light).queryByRole('radio', { name: 'Nord' })).toBeNull();
    fireEvent.click(within(light).getByRole('radio', { name: 'Solarized Light' }));
    await waitFor(() => expect(appearanceOf(bridge)?.lightTheme).toBe('solarized-light'));
    const dark = screen.getByRole('group', { name: 'Dark theme' });
    fireEvent.click(within(dark).getByRole('radio', { name: 'Tokyo Night' }));
    await waitFor(() => expect(appearanceOf(bridge)?.darkTheme).toBe('tokyo-night'));
  });

  it('tweaks the accent, fonts, text size, density and motion', async () => {
    const { bridge } = await openAppearance();
    fireEvent.change(screen.getByLabelText('Accent colour'), { target: { value: '#3366FF' } });
    await waitFor(() => expect(appearanceOf(bridge)?.accent).toBe('#3366ff'));
    fireEvent.click(screen.getByRole('button', { name: 'Use the theme’s' }));
    await waitFor(() => expect(appearanceOf(bridge)?.accent).toBeNull());
    // One change after another, as a person makes them: each waits for the one before.
    const changes = [
      ['Text font', 'system', { uiFont: 'system' }],
      ['Text size', '120', { textSize: 120 }],
      ['Density', 'compact', { density: 'compact' }],
      ['Motion', 'always', { reduceMotion: 'always' }],
    ] as const;
    for (const [label, value, expected] of changes) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      await waitFor(() => expect(appearanceOf(bridge)).toMatchObject(expected));
    }
    expect(appearanceOf(bridge)).toMatchObject({ uiFont: 'system', textSize: 120 });
    expect(document.documentElement.style.fontSize).toBe('120%');
    expect(screen.getByText('120%')).toBeDefined();
    // 120 of 90 to 125: the slider's track fills six sevenths of the way.
    const slider = screen.getByRole('slider', { name: 'Text size' });
    expect(slider.style.getPropertyValue('--slider-fill')).toBe('85.7%');
  });

  it('stores the accent once the picker settles, not on every step of a drag', async () => {
    const { bridge } = await openAppearance();
    const picker = screen.getByLabelText('Accent colour');
    for (const value of ['#110000', '#220000', '#330000']) {
      fireEvent.change(picker, { target: { value } });
    }
    expect((picker as HTMLInputElement).value).toBe('#330000');
    await waitFor(() => expect(appearanceOf(bridge)?.accent).toBe('#330000'));
    const accents = bridge.settings.change.mock.calls.filter(
      ([update]) => update.appearance?.accent,
    );
    expect(accents).toHaveLength(1);
    fireEvent.change(picker, { target: { value: '#440000' } });
    fireEvent.blur(picker);
    await waitFor(() => expect(appearanceOf(bridge)?.accent).toBe('#440000'));
  });

  it('paints PartyCast Dark when the themes could not be loaded', async () => {
    const services = testServices();
    const empty = new AppearanceClient(services.bridge, { themes: [], fonts: [] });
    render(<App services={{ ...services, appearance: empty }} />);
    await screen.findByRole('heading', { level: 1 });
    expect(document.documentElement.style.getPropertyValue('--color-night')).toBe(
      BASE_THEMES.dark.colors.background.app,
    );
  });

  it('lists the pairs an imported theme misses, and why a file was refused', async () => {
    const { bridge } = await openAppearance();
    const warning = {
      foreground: 'text.muted',
      background: 'background.main',
      ratio: 4.5,
      actual: 2.1,
    };
    bridge.themes.import.mockResolvedValueOnce({
      ok: true,
      theme: { ...BASE_THEMES.light, name: 'Mine' },
      inherited: 0,
      contrast: [warning],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import a theme…' }));
    expect(await screen.findByText('Imported Mine.')).toBeDefined();
    expect(screen.getByText('text.muted on background.main: 2.1:1, needs 4.5:1')).toBeDefined();
    bridge.themes.import.mockResolvedValueOnce({
      ok: false,
      errors: ['colors.text.normal: a colour'],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Import a theme…' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'colors.text.normal: a colour',
    );
    bridge.themes.import.mockRejectedValueOnce(new Error('EACCES'));
    fireEvent.click(screen.getByRole('button', { name: 'Import a theme…' }));
    expect(await screen.findByText(/could not be read or saved/)).toBeDefined();
  });

  it('exports the theme as it looks', async () => {
    const { bridge } = await openAppearance();
    fireEvent.click(screen.getByRole('button', { name: 'Export this theme…' }));
    expect(await screen.findByText('Theme saved.')).toBeDefined();
    expect(bridge.themes.export).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'partycast-classic', density: 'compact' }),
    );
  });

  it('adds fonts, says why one was refused, and removes them', async () => {
    const { bridge, services } = await openAppearance();
    expect(screen.getByText('No fonts added yet.')).toBeDefined();
    bridge.fonts.import.mockResolvedValueOnce({ ok: false, problem: 'notFont' });
    fireEvent.click(screen.getByRole('button', { name: 'Add a font…' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That file is not a WOFF2, TrueType or OpenType font.',
    );
    const font = { id: 'a'.repeat(64), family: 'Inter', format: 'woff2' as const };
    bridge.fonts.list.mockResolvedValue([font]);
    await act(() => services.appearance.load());
    expect(screen.getAllByRole('option', { name: 'Inter' })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Inter' }));
    expect(bridge.fonts.remove).toHaveBeenCalledWith(font.id);
  });

  it('removes an imported theme, not a built-in one, falling back to its scheme', async () => {
    const { bridge, services } = await openAppearance();
    expect(screen.queryByRole('button', { name: /^Remove PartyCast/ })).toBeNull();
    const mine = { ...BASE_THEMES.light, id: 'mine', name: 'Mine' };
    bridge.themes.list.mockResolvedValue([{ theme: mine, builtIn: false }]);
    await act(() => services.appearance.load());
    fireEvent.click(screen.getByRole('radio', { name: 'Mine' }));
    await waitFor(() => expect(appearanceOf(bridge)?.theme).toBe('mine'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Mine' }));
    expect(bridge.themes.remove).toHaveBeenCalledWith('mine');
    await waitFor(() => expect(appearanceOf(bridge)?.theme).toBe('partycast-light'));
  });

  it('moves only the settings that named a removed theme', () => {
    const removed = { ...BASE_THEMES.light, id: 'mine' };
    const appearance = { ...DEFAULT_APPEARANCE, theme: 'nord', lightTheme: 'mine' };
    expect(replacingRemoved(appearance, removed)).toEqual({ lightTheme: 'partycast-light' });
    expect(replacingRemoved(DEFAULT_APPEARANCE, removed)).toEqual({});
  });

  it('speaks Brazilian Portuguese', async () => {
    await openAppearance('pt-BR');
    expect(screen.getByRole('group', { name: 'Tema' })).toBeDefined();
    expect(screen.getByLabelText('Cor de destaque')).toBeDefined();
    expect(DEFAULT_APPEARANCE.theme).toBe('partycast-classic');
  });
});
