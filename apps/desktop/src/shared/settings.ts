// This device's settings (ADR 0011): the main process stores them in `settings.json` and
// validates every change; the renderer reads and changes them through the bridge. Plain
// types and defaults only, so the renderer can import them without the schema.

import type { ShareQuality } from './capture';
import { DEFAULT_DEVICES, type DeviceSettings } from './devices';
import type { LocaleChoice } from './locale';
import type { Density } from './themes/theme';

/** The version of `settings.json` this build writes; older files are migrated forward. */
export const SETTINGS_VERSION = 10;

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

/** The fields of a profile; each one a server shows follows the default unless set for it. */
export const PROFILE_FIELDS = ['nickname', 'picture'] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

/** The default's value of each field, as last sent to one server; absent: not sent yet. */
export interface SentProfile {
  readonly nickname?: string;
  /** The default picture's digest then; `null`: none. */
  readonly picture?: string | null;
}

/**
 * One server's profile (ADR 0016): the fields set for it alone, whose values the server
 * keeps, and what of the default the other fields were last sent.
 */
export interface ServerProfile {
  readonly custom: readonly ProfileField[];
  readonly sent: SentProfile;
}

/**
 * A server whose record is missing or damaged: every field is its own, kept as it is, and
 * nothing of the default is sent to it.
 */
export const OWN_FIELDS: ServerProfile = { custom: [...PROFILE_FIELDS], sent: {} };

/** Servers with a profile record, at most. */
export const MAX_PROFILE_SERVERS = 500;

export interface ProfileSettings {
  /**
   * The default nickname: every server shows it unless the person set another for that
   * server, and joining uses it when the nickname is left empty. Empty when there is none.
   */
  readonly nickname: string;
  /**
   * The default picture: the SHA-256 of a 512-pixel PNG the main process keeps in the
   * profile folder. `null`: none, so servers show initials.
   */
  readonly picture: string | null;
  /**
   * Each server's profile, by origin. Joining records one; a server without one, joined
   * before fields had defaults, gets one the first time it is seen (profiles.md §4).
   */
  readonly servers: Readonly<Record<string, ServerProfile>>;
  /**
   * The default fields that were lost or damaged (an unreadable or damaged file, or one
   * from a newer version) and that the person has neither set nor kept since: the default
   * of each is sent to no server until they do (ADR 0016). Only the main process changes
   * it.
   */
  readonly unconfirmed: readonly ProfileField[];
}

/** Whether the default of `field` may be used: it was not lost, or was set or kept since. */
export const isConfirmed = (profile: ProfileSettings, field: ProfileField): boolean =>
  !profile.unconfirmed.includes(field);

/**
 * How the microphone opens in voice: whenever the person speaks; only while a key is held
 * (push to talk); or whenever they speak except while the key is held (push to mute).
 */
export const INPUT_MODES = ['voiceActivity', 'pushToTalk', 'pushToMute'] as const;
export type InputMode = (typeof INPUT_MODES)[number];

/** How long, in milliseconds, push-to-talk keeps the microphone open after the key. */
export const MAX_RELEASE_DELAY = 2000;
/** The steps the release delay is chosen in, in milliseconds. */
export const RELEASE_DELAY_STEP = 50;

/** Per-user volume, in percent of the volume they arrive at. */
export const MIN_VOLUME = 0;
export const MAX_VOLUME = 200;
/** Volumes remembered at most; the oldest beyond this are dropped. */
export const MAX_VOLUMES = 500;

export interface VoiceSettings {
  readonly inputMode: InputMode;
  /**
   * The key held to talk, or to mute in push-to-mute, as `KeyboardEvent.code`, such as
   * `Backquote`.
   */
  readonly pushToTalkKey: string;
  /**
   * In push-to-talk, how long the microphone stays open after the key is let go, so the
   * end of a word is not cut: 0 to `MAX_RELEASE_DELAY` milliseconds.
   */
  readonly releaseDelay: number;
  /**
   * Volumes set for people, by `<server fingerprint>/<member id>`. People without one are
   * heard at 100%.
   */
  readonly volumes: Readonly<Record<string, number>>;
  /** The stream quality last chosen in the share picker, which it starts at next time. */
  readonly shareQuality: ShareQuality;
  /** Short sounds when people join and leave voice, and when the microphone mutes. */
  readonly sounds: boolean;
  /** How loud those sounds play, in percent. */
  readonly soundVolume: number;
  /**
   * Blur what is behind the member on camera, on their computer (ADR 0037). While on, no
   * frame the blur has not processed is sent: the camera stays off when it cannot.
   */
  readonly cameraBlur: boolean;
}

export const MAX_SOUND_VOLUME = 100;

export const DEFAULT_VOICE: VoiceSettings = {
  inputMode: 'voiceActivity',
  pushToTalkKey: 'Backquote',
  releaseDelay: 200,
  volumes: {},
  shareQuality: 'standard',
  sounds: true,
  soundVolume: 50,
  cameraBlur: false,
};

/**
 * Keys that cannot hold push-to-talk: Enter and Tab type and move focus, and Escape
 * cancels choosing a key.
 */
export const UNBINDABLE_KEYS: readonly string[] = ['Enter', 'NumpadEnter', 'Tab', 'Escape'];

/** Whether `code`, a `KeyboardEvent.code`, can be the push-to-talk key. */
export function isBindableKey(code: string): boolean {
  return /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(code) && !UNBINDABLE_KEYS.includes(code);
}

/** Where a person's volume is kept: their server's fingerprint and their member id. */
export function volumeKey(fingerprint: string, memberId: number): string {
  return `${fingerprint}/${memberId}`;
}

/** Updates (ADR 0014). */
export interface UpdateSettings {
  /**
   * Download and install new versions without asking: at launch, before the window
   * opens, and in the background, installed on the next restart. Off: only check.
   */
  readonly automatic: boolean;
}

/** The main window (ADR 0014). */
export interface WindowSettings {
  /**
   * Closing the window hides it and PartyCast keeps running in the system tray, where
   * the system has one (Linux needs a StatusNotifier host). Off: closing quits.
   */
  readonly closeToTray: boolean;
}

/** How the app is laid out on this device. */
export interface LayoutSettings {
  /**
   * The servers, by origin, whose member list the person hid. The others show it beside
   * the conversation wherever the window leaves the conversation room enough.
   */
  readonly membersHidden: readonly string[];
}

/** Notices the person dismissed on this device, which then stay away. */
export interface NoticeSettings {
  /**
   * The warning that the identity is stored unencrypted, without a system keyring. Once
   * dismissed, Advanced in the User Settings still says so.
   */
  readonly identityDismissed: boolean;
}

export const DEFAULT_UPDATES: UpdateSettings = { automatic: true };
export const DEFAULT_WINDOW: WindowSettings = { closeToTray: true };
export const DEFAULT_LAYOUT: LayoutSettings = { membersHidden: [] };
export const DEFAULT_NOTICES: NoticeSettings = { identityDismissed: false };

export interface Settings {
  readonly locale: LocaleChoice;
  readonly appearance: AppearanceSettings;
  readonly profile: ProfileSettings;
  /** The microphone, speakers and camera; each "System default" unless one is chosen. */
  readonly devices: DeviceSettings;
  readonly voice: VoiceSettings;
  readonly updates: UpdateSettings;
  readonly window: WindowSettings;
  readonly layout: LayoutSettings;
  readonly notices: NoticeSettings;
}

/** A change to the settings: each key given replaces that setting whole. */
export type SettingsUpdate = { readonly [K in keyof Settings]?: Settings[K] };

/**
 * New installs start in PartyCast Classic. Settings already stored keep the theme they
 * name, so the default changing never changes anyone's theme.
 */
export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'partycast-classic',
  followSystem: false,
  darkTheme: 'partycast-classic',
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
  profile: { nickname: '', picture: null, servers: {}, unconfirmed: [] },
  devices: DEFAULT_DEVICES,
  voice: DEFAULT_VOICE,
  updates: DEFAULT_UPDATES,
  window: DEFAULT_WINDOW,
  layout: DEFAULT_LAYOUT,
  notices: DEFAULT_NOTICES,
};
