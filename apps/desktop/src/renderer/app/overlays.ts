// What covers the app, one at a time: the quick switcher, the shortcut sheet, or the
// User Settings at one of their sections. Opened by shortcuts, the title bar and the
// gear buttons; views read it through `useSyncExternalStore`.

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
  | { readonly kind: 'settings'; readonly section: SettingsSection };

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

  close(): void {
    if (this.current) {
      this.current = undefined;
      this.listeners.emit();
    }
  }
}
