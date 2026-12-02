import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings';
import { shareQualityIn } from './quality';

/** Settings whose writes the test lets land, one at a time. */
function slowSettings() {
  let current: Settings = DEFAULT_SETTINGS;
  const writes: (() => void)[] = [];
  const settings = {
    get: () => current,
    changeWith: vi.fn((update: (settings: Settings) => Partial<Settings>) => {
      const next = { ...current, ...update(current) } as Settings;
      return new Promise<Settings>((resolve) => {
        writes.push(() => {
          current = next;
          resolve(next);
        });
      });
    }),
  };
  const land = async () => {
    writes.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { settings, land };
}

describe('the stream quality chosen last', () => {
  it('starts the next picker at the quality just chosen, before its write lands', async () => {
    const { settings, land } = slowSettings();
    const quality = shareQualityIn(settings as never);
    expect(quality.last()).toBe(DEFAULT_SETTINGS.voice.shareQuality);
    quality.remember('highest');
    expect(quality.last()).toBe('highest');
    await land();
    expect(settings.get().voice.shareQuality).toBe('highest');
    expect(quality.last()).toBe('highest');
  });

  it('keeps the latest of two choices while the first is still being written', async () => {
    const { settings, land } = slowSettings();
    const quality = shareQualityIn(settings as never);
    quality.remember('high');
    quality.remember('standard');
    await land();
    expect(quality.last()).toBe('standard');
    await land();
    expect(quality.last()).toBe('standard');
  });

  it('falls back to the settings when the write fails', async () => {
    const settings = {
      get: () => DEFAULT_SETTINGS,
      changeWith: vi.fn(() => Promise.reject(new Error('disk full'))),
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const quality = shareQualityIn(settings as never);
    quality.remember('highest');
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    await Promise.resolve();
    expect(quality.last()).toBe(DEFAULT_SETTINGS.voice.shareQuality);
  });
});
