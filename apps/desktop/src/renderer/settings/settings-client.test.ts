import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../shared/settings';
import { fakeBridge } from '../test-support/bridge';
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
