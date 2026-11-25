import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_PREFERENCES,
  PREFERENCES_KEY,
  type PreferenceStorage,
  PreferencesStore,
} from './preferences';

function memory(initial?: string): PreferenceStorage & { items: Map<string, string> } {
  const items = new Map<string, string>(initial === undefined ? [] : [[PREFERENCES_KEY, initial]]);
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

describe('PreferencesStore', () => {
  it('defaults to the dark theme and the system language', () => {
    expect(new PreferencesStore(undefined).get()).toEqual({ locale: 'system', theme: 'dark' });
    expect(new PreferencesStore(memory()).get()).toBe(DEFAULT_PREFERENCES);
  });

  it('saves changes per device and tells subscribers', () => {
    const storage = memory();
    const store = new PreferencesStore(storage);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.update({ theme: 'light' });
    store.update({ locale: 'pt-BR' });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(new PreferencesStore(storage).get()).toEqual({ locale: 'pt-BR', theme: 'light' });
    unsubscribe();
    store.update({ theme: 'dark' });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('ignores saved values it does not understand', () => {
    expect(new PreferencesStore(memory('{"locale":"fr","theme":"neon"}')).get()).toEqual(
      DEFAULT_PREFERENCES,
    );
    expect(new PreferencesStore(memory('not json')).get()).toEqual(DEFAULT_PREFERENCES);
    expect(new PreferencesStore(memory('"dark"')).get()).toEqual(DEFAULT_PREFERENCES);
  });

  it('keeps working when storage refuses writes', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = new PreferencesStore({
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    });
    store.update({ theme: 'light' });
    expect(store.get().theme).toBe('light');
  });
});
