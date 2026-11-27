// This device's settings (ADR 0011): the main process stores them in `settings.json` and
// validates every change; the renderer reads and changes them through the bridge. Plain
// types and defaults only, so the renderer can import them without the schema.

import type { LocaleChoice } from './locale';

/** The version of `settings.json` this build writes; older files are migrated forward. */
export const SETTINGS_VERSION = 1;

export const THEME_CHOICES = ['dark', 'light'] as const;

export type ThemeChoice = (typeof THEME_CHOICES)[number];

export interface ProfileSettings {
  /** The nickname that pre-fills joining a server; empty when there is none. */
  readonly nickname: string;
}

export interface Settings {
  readonly locale: LocaleChoice;
  readonly theme: ThemeChoice;
  readonly profile: ProfileSettings;
}

/** A change to the settings: each key given replaces that setting whole. */
export type SettingsUpdate = { readonly [K in keyof Settings]?: Settings[K] };

export const DEFAULT_SETTINGS: Settings = {
  locale: 'system',
  theme: 'dark',
  profile: { nickname: '' },
};
