// Per-device display preferences, kept in the renderer's local storage: the language
// choice and the theme. Storage may be unavailable, so every access is guarded.

import { isLocaleChoice, type LocaleChoice } from '../i18n/locale';

export type Theme = 'dark' | 'light';

export interface Preferences {
  readonly locale: LocaleChoice;
  readonly theme: Theme;
}

/** The part of `Storage` the store uses; `window.localStorage` in the app. */
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PREFERENCES_KEY = 'partycast.preferences';

export const DEFAULT_PREFERENCES: Preferences = { locale: 'system', theme: 'dark' };

export class PreferencesStore {
  private value: Preferences;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: PreferenceStorage | undefined) {
    this.value = load(storage);
  }

  readonly get = (): Preferences => this.value;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  update(change: Partial<Preferences>): void {
    this.value = { ...this.value, ...change };
    try {
      this.storage?.setItem(PREFERENCES_KEY, JSON.stringify(this.value));
    } catch (error) {
      console.warn('Could not save preferences', error);
    }
    for (const listener of this.listeners) {
      listener();
    }
  }
}

function load(storage: PreferenceStorage | undefined): Preferences {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? 'null');
    if (typeof saved !== 'object' || saved === null) {
      return DEFAULT_PREFERENCES;
    }
    const { locale, theme } = saved as Record<string, unknown>;
    return {
      locale: isLocaleChoice(locale) ? locale : DEFAULT_PREFERENCES.locale,
      theme: theme === 'light' || theme === 'dark' ? theme : DEFAULT_PREFERENCES.theme,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}
