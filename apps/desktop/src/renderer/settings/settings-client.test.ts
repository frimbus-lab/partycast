import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { fakeBridge } from '../test-support/bridge';
import { importLegacyPreferences, LEGACY_PREFERENCES_KEY } from './legacy';
import { SettingsClient } from './settings-client';

/** The broadcast arrives on its own, after the answer, as it does over IPC. */
const broadcast = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SettingsClient', () => {
  it('shows the defaults until the stored settings load', async () => {
    const bridge = fakeBridge();
    bridge.settings.get.mockResolvedValue({ ...DEFAULT_SETTINGS, locale: 'pt-BR' });
    const client = new SettingsClient(bridge.settings);
    const seen = vi.fn();
    client.subscribe(seen);
    expect(client.get()).toBe(DEFAULT_SETTINGS);
    await client.load();
    expect(client.get().locale).toBe('pt-BR');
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
    bridge.changeSettings({ ...DEFAULT_SETTINGS, locale: 'pt-BR' });
    answer(DEFAULT_SETTINGS);
    await loading;
    expect(client.get().locale).toBe('pt-BR');
    await client.load();
    expect(bridge.settings.onChange).toHaveBeenCalledTimes(1);
  });
});

describe('SettingsClient and a change it made', () => {
  it('tells its listeners once, though the change comes back as answer and broadcast', async () => {
    const bridge = fakeBridge();
    // Over IPC, the answer and the broadcast are equal settings but not the same object.
    bridge.settings.change.mockImplementation((update) => {
      const stored = { ...DEFAULT_SETTINGS, ...update };
      bridge.changeSettings(structuredClone(stored));
      return Promise.resolve(structuredClone(stored));
    });
    const client = new SettingsClient(bridge.settings);
    await client.load();
    const seen = vi.fn();
    client.subscribe(seen);
    await client.change({ locale: 'pt-BR' });
    await broadcast();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(client.get().locale).toBe('pt-BR');
    bridge.changeSettings({ ...DEFAULT_SETTINGS, locale: 'en' });
    await broadcast();
    expect(seen).toHaveBeenCalledTimes(2);
  });
});

describe('SettingsClient.changeFrom', () => {
  it('builds each change on the settings the one before stored', async () => {
    const bridge = fakeBridge();
    const client = new SettingsClient(bridge.settings);
    const first = client.changeFrom(() => ({ locale: 'pt-BR' }));
    const second = client.changeFrom((current) => ({
      appearance: { ...current.appearance, accent: current.locale === 'pt-BR' ? '#123456' : null },
    }));
    await Promise.all([first, second]);
    expect(client.get()).toMatchObject({ locale: 'pt-BR', appearance: { accent: '#123456' } });
  });

  it('goes on after a change the main process refused', async () => {
    const bridge = fakeBridge();
    const client = new SettingsClient(bridge.settings);
    bridge.settings.change.mockRejectedValueOnce(new TypeError('refused'));
    await expect(client.changeFrom(() => ({ locale: 'en' }))).rejects.toThrow('refused');
    expect((await client.changeFrom(() => ({ locale: 'pt-BR' }))).locale).toBe('pt-BR');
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

describe('SettingsClient.isLoaded', () => {
  it('turns true once the settings loaded, and tells the listeners', async () => {
    const client = new SettingsClient(fakeBridge().settings);
    const seen = vi.fn();
    client.subscribe(seen);
    expect(client.isLoaded()).toBe(false);
    await client.load();
    expect(client.isLoaded()).toBe(true);
    // The stored settings are the defaults: only loading itself is news.
    expect(seen).toHaveBeenCalledTimes(1);
    await client.load();
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
