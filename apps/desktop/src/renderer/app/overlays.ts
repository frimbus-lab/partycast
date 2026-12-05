// What covers the app, one at a time: the quick switcher, the shortcut sheet, or the
// User Settings at one of their sections, possibly at one setting. Opened by shortcuts,
// the title bar, the gear buttons and the searches; views read it through
// `useSyncExternalStore`.

import { type SettingId, settingEntry } from '../settings/search/catalog';
import { Listeners } from './listeners';

export const SETTINGS_SECTIONS = [
  'profile',
  'devices',
  'appearance',
  'voice',
  'notifications',
  'keybinds',
  'language',
  'window',
  'updates',
  'advanced',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export type Overlay =
  | { readonly kind: 'switcher' }
  | { readonly kind: 'sheet' }
  | {
      readonly kind: 'settings';
      readonly section: SettingsSection;
      /** A setting to bring into view and focus; a new object for each request. */
      readonly setting?: { readonly id: SettingId };
    };

export class Overlays {
  private current: Overlay | undefined;
  private readonly listeners = new Listeners();

  readonly get = (): Overlay | undefined => this.current;

  readonly subscribe = this.listeners.add;

  open(overlay: Overlay): void {
    this.current = overlay;
    this.listeners.emit();
  }

  /** The settings at `section`, or as they are if they are open already. */
  openSettings(section: SettingsSection = 'profile'): void {
    if (this.current?.kind !== 'settings') {
      this.open({ kind: 'settings', section });
    }
  }

  /** The settings at the section of setting `id`, which then shows and focuses it. */
  goToSetting(id: SettingId): void {
    this.open({ kind: 'settings', section: settingEntry(id).section, setting: { id } });
  }

  close(): void {
    if (this.current) {
      this.current = undefined;
      this.listeners.emit();
    }
  }
}
