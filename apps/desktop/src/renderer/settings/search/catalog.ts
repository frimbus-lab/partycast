// Every setting a person can find by typing, in the User Settings search and the quick
// switcher: its id, the section it lives in, and the message of its label. Its extra
// words, which people may type instead ("PTT", "mic", "dark mode"), are the message
// `settingWords.<id>` in each language. The control carries `data-setting="<id>"` on
// itself or on the field around it; catalog.test.tsx fails when the two drift apart.

import type { SettingsSection } from '../../app/overlays';
import type { MessageKey, MessageParams } from '../../i18n/types';
import { SETTING_IDS, type SettingId } from './setting-ids';

export type { SettingId } from './setting-ids';

/** A message without placeholders, which a label can be. */
export type PlainKey = {
  [K in MessageKey]: MessageParams<K> extends undefined ? K : never;
}[MessageKey];

/** The settings that bring others into view. */
type RevealId = 'followSystem' | 'inputMode' | 'sounds';

/**
 * A setting shown only in some states. Going to it while it is not shown, or cannot be
 * changed, focuses `reveal`, the setting that brings it (or the section's tab, without
 * one), and says `note` in one line.
 */
export interface Hidden {
  readonly reveal?: RevealId;
  readonly note: PlainKey;
}

/** Where a setting lives and what it is called. */
interface Placement {
  readonly section: SettingsSection;
  readonly label: PlainKey;
  readonly hidden?: Hidden;
}

export interface SettingEntry extends Placement {
  readonly id: SettingId;
}

const byFollowing: Hidden = { reveal: 'followSystem', note: 'settingsSearch.hidden.theme' };
const byInputMode = (note: PlainKey): Hidden => ({ reveal: 'inputMode', note });

const CATALOG: Readonly<Record<SettingId, Placement>> = {
  nickname: { section: 'profile', label: 'settings.profile.nickname' },
  picture: { section: 'profile', label: 'settings.profile.picture' },
  linkedDevices: { section: 'devices', label: 'settingsSearch.labels.linkedDevices' },
  linkDevice: { section: 'devices', label: 'linking.heading' },
  followSystem: { section: 'appearance', label: 'settings.appearance.followSystem' },
  theme: { section: 'appearance', label: 'settings.appearance.theme', hidden: byFollowing },
  darkTheme: {
    section: 'appearance',
    label: 'settings.appearance.darkTheme',
    hidden: { reveal: 'followSystem', note: 'settingsSearch.hidden.schemeThemes' },
  },
  lightTheme: {
    section: 'appearance',
    label: 'settings.appearance.lightTheme',
    hidden: { reveal: 'followSystem', note: 'settingsSearch.hidden.schemeThemes' },
  },
  accent: { section: 'appearance', label: 'settings.appearance.accent' },
  uiFont: { section: 'appearance', label: 'settings.appearance.uiFont' },
  codeFont: { section: 'appearance', label: 'settings.appearance.codeFont' },
  textSize: { section: 'appearance', label: 'settings.appearance.textSize' },
  density: { section: 'appearance', label: 'settings.appearance.density' },
  motion: { section: 'appearance', label: 'settings.appearance.motion' },
  themeFiles: { section: 'appearance', label: 'settings.appearance.files' },
  fonts: { section: 'appearance', label: 'settings.appearance.fonts' },
  microphone: { section: 'voice', label: 'settings.voice.microphone' },
  speaker: { section: 'voice', label: 'settings.voice.speaker' },
  camera: { section: 'voice', label: 'settings.voice.camera' },
  cameraBlur: { section: 'voice', label: 'voice.blur.on' },
  inputMode: { section: 'voice', label: 'voice.input.mode' },
  pushKey: {
    section: 'voice',
    label: 'voice.input.key',
    hidden: byInputMode('settingsSearch.hidden.pushKey'),
  },
  releaseDelay: {
    section: 'voice',
    label: 'voice.input.delay',
    hidden: byInputMode('settingsSearch.hidden.releaseDelay'),
  },
  sounds: { section: 'voice', label: 'voice.sounds.on' },
  soundVolume: {
    section: 'voice',
    label: 'voice.sounds.volume',
    hidden: { reveal: 'sounds', note: 'settingsSearch.hidden.soundVolume' },
  },
  serverNotifications: {
    section: 'notifications',
    label: 'settingsSearch.labels.serverNotifications',
    hidden: { note: 'settings.notifications.none' },
  },
  shortcuts: { section: 'keybinds', label: 'shortcuts.title' },
  language: { section: 'language', label: 'settings.language.label' },
  closeToTray: { section: 'window', label: 'updates.window.closeToTray' },
  checkUpdates: {
    section: 'updates',
    label: 'updates.check',
    hidden: { note: 'settingsSearch.hidden.automaticUpdates' },
  },
  automaticUpdates: {
    section: 'updates',
    label: 'updates.automatic',
    hidden: { note: 'settingsSearch.hidden.automaticUpdates' },
  },
  logs: { section: 'advanced', label: 'settings.advanced.logs' },
  recoveryPhrase: { section: 'advanced', label: 'myPhrase.heading' },
  version: { section: 'advanced', label: 'settings.advanced.version' },
};

/** Every setting, in the order the settings show them, section by section. */
export const CATALOG_ENTRIES: readonly SettingEntry[] = SETTING_IDS.map(settingEntry);

export function settingEntry(id: SettingId): SettingEntry {
  return { id, ...CATALOG[id] };
}
