import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { fakeBridge } from '../test-support/bridge';
import { importLegacyPreferences, LEGACY_PREFERENCES_KEY } from './legacy';
import { SettingsClient } from './settings-client';

describe('SettingsClient', () => {
  it('shows the defaults until the stored settings load', async () => {
    const bridge = fakeBridge();
    bridge.settings.get.mockResolvedValue({ ...DEFAULT_SETTINGS, theme: 'light' });
    const client = new SettingsClient(bridge.settings);
    const seen = vi.fn();
    client.subscribe(seen);
    expect(client.get()).toBe(DEFAULT_SETTINGS);
    await client.load();
    expect(client.get().theme).toBe('light');
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('takes the settings the main process stored after a change', async () => {
    const bridge = fakeBridge();
    const client = new SettingsClient(bridge.settings);
    await client.load();
    expect(await client.change({ locale: 'pt-BR' })).toEqual({
      ...DEFAULT_SETTINGS,
      locale: 'pt-BR',
    });
    expect(client.get().locale).toBe('pt-BR');
    expect(bridge.settings.change).toHaveBeenCalledWith({ locale: 'pt-BR' });
  });

  it('follows changes made in any window, even while loading', async () => {
    const bridge = fakeBridge();
    let answer: (value: typeof DEFAULT_SETTINGS) => void = () => undefined;
    bridge.settings.get.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const client = new SettingsClient(bridge.settings);
    const loading = client.load();
    bridge.changeSettings({ ...DEFAULT_SETTINGS, theme: 'light' });
    answer(DEFAULT_SETTINGS);
    await loading;
    expect(client.get().theme).toBe('light');
    await client.load();
    expect(bridge.settings.onChange).toHaveBeenCalledTimes(1);
  });
});

describe('importLegacyPreferences', () => {
  function storage(saved: string | null) {
    const items = new Map(saved === null ? [] : [[LEGACY_PREFERENCES_KEY, saved]]);
    return {
      items,
      getItem: vi.fn((key: string) => items.get(key) ?? null),
      removeItem: vi.fn((key: string) => void items.delete(key)),
    };
  }

  it('hands the saved language and theme to the main process once, then removes them', async () => {
    const saved = storage(JSON.stringify({ locale: 'pt-BR', theme: 'light' }));
    const settings = { importLegacy: vi.fn(() => Promise.resolve(DEFAULT_SETTINGS)) };
    await importLegacyPreferences(saved, settings);
    expect(settings.importLegacy).toHaveBeenCalledWith({ locale: 'pt-BR', theme: 'light' });
    expect(saved.items.size).toBe(0);
    await importLegacyPreferences(saved, settings);
    expect(settings.importLegacy).toHaveBeenCalledTimes(1);
  });

  it('passes on what cannot be parsed as nothing, for the defaults', async () => {
    const settings = { importLegacy: vi.fn(() => Promise.resolve(DEFAULT_SETTINGS)) };
    await importLegacyPreferences(storage('{oops'), settings);
    expect(settings.importLegacy).toHaveBeenCalledWith(null);
  });

  it('keeps them for the next start when the main process cannot take them', async () => {
    const saved = storage('{}');
    const settings = { importLegacy: vi.fn(() => Promise.reject(new Error('disk full'))) };
    await expect(importLegacyPreferences(saved, settings)).rejects.toThrow('disk full');
    expect(saved.items.size).toBe(1);
  });

  it('does nothing without storage, or when storage throws', async () => {
    const settings = { importLegacy: vi.fn(() => Promise.resolve(DEFAULT_SETTINGS)) };
    await importLegacyPreferences(undefined, settings);
    const broken = storage('{}');
    broken.getItem.mockImplementation(() => {
      throw new Error('denied');
    });
    await importLegacyPreferences(broken, settings);
    expect(settings.importLegacy).not.toHaveBeenCalled();
  });
});
