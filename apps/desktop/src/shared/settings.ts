// This device's settings (ADR 0011): the main process stores them in `settings.json` and
// validates every change; the renderer reads and changes them through the bridge. Plain
// types and defaults only, so the renderer can import them without the schema.

import { DEFAULT_DEVICES, type DeviceSettings } from './devices';
import type { LocaleChoice } from './locale';
import type { Density } from './themes/theme';

/** The version of `settings.json` this build writes; older files are migrated forward. */
export const SETTINGS_VERSION = 3;

/** A font for the UI or for code: the theme's, the system's, or one the person added. */
export type FontChoice = 'theme' | 'system' | `custom:${string}`;

/** Text size, in percent of the theme's, from 90 to 125 in steps of 5. */
export const TEXT_SIZES = [90, 95, 100, 105, 110, 115, 120, 125] as const;

export interface AppearanceSettings {
  /** The theme shown, by id, unless the system's light or dark preference is followed. */
  readonly theme: string;
  /** Show `darkTheme` or `lightTheme` as the system prefers. */
  readonly followSystem: boolean;
  readonly darkTheme: string;
  readonly lightTheme: string;
  /** An accent over any theme, `#rrggbb`; `null` keeps the theme's. */
  readonly accent: string | null;
  readonly uiFont: FontChoice;
  readonly codeFont: FontChoice;
  readonly textSize: number;
  readonly density: 'theme' | Density;
  /** Motion stays off when the system asks for less of it, or always. */
  readonly reduceMotion: 'system' | 'always';
}

export interface ProfileSettings {
  /** The nickname that pre-fills joining a server; empty when there is none. */
  readonly nickname: string;
}

export interface Settings {
  readonly locale: LocaleChoice;
  readonly appearance: AppearanceSettings;
  readonly profile: ProfileSettings;
  /** The microphone, speakers and camera; each "System default" unless one is chosen. */
  readonly devices: DeviceSettings;
}

/** A change to the settings: each key given replaces that setting whole. */
export type SettingsUpdate = { readonly [K in keyof Settings]?: Settings[K] };

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'partycast-dark',
  followSystem: false,
  darkTheme: 'partycast-dark',
  lightTheme: 'partycast-light',
  accent: null,
  uiFont: 'theme',
  codeFont: 'theme',
  textSize: 100,
  density: 'theme',
  reduceMotion: 'system',
};

export const DEFAULT_SETTINGS: Settings = {
  locale: 'system',
  appearance: DEFAULT_APPEARANCE,
  profile: { nickname: '' },
  devices: DEFAULT_DEVICES,
};
