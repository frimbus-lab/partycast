// The schema of the settings, in zod: what a change may contain, and how a stored file is
// read back, where each setting that does not fit falls back to its default alone, so a
// bad value costs that setting, not every setting.

import { z } from 'zod';

import {
  DEFAULT_DEVICES,
  DEVICE_KINDS,
  type DeviceSettings,
  MAX_DEVICE_ID,
  MAX_DEVICE_LABEL,
} from '../../shared/devices';
import { LOCALES } from '../../shared/locale';
import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import { isDigest } from '../../shared/profile';
import {
  type AppearanceSettings,
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  DEFAULT_VOICE,
  type FontChoice,
  isBindableKey,
  MAX_PROFILE_SERVERS,
  MAX_VOLUME,
  MAX_VOLUMES,
  MIN_VOLUME,
  type ProfileSettings,
  type ServerProfile,
  type Settings,
  type SettingsUpdate,
  TEXT_SIZES,
  type UpdateSettings,
  type VoiceSettings,
  type WindowSettings,
} from '../../shared/settings';

/** A nickname as joining would send it (normalized), or empty for none. */
const nickname = z
  .string()
  .max(MAX_NICKNAME_LENGTH * 4)
  .refine((value) => {
    const check = checkNickname(value);
    return value === '' || (check.ok && check.nickname === value);
  }, 'not a normalized nickname');

const locale = z.union([z.literal('system'), z.enum(LOCALES)]);
const digest = z.string().refine(isDigest, 'not a digest');
const origin = z
  .string()
  .max(2048)
  .regex(/^https?:\/\/[^/]+$/);
const sent = z.strictObject({ nickname, picture: digest.nullable() });
const serverProfile = z.discriminatedUnion('follows', [
  z.strictObject({ follows: z.literal(false) }),
  z.strictObject({ follows: z.literal(true), sent: sent.nullable() }),
]);
const servers = (entry: z.ZodType<ServerProfile>) =>
  z.record(origin, entry).refine((entries) => Object.keys(entries).length <= MAX_PROFILE_SERVERS);
const profile: z.ZodType<ProfileSettings> = z.strictObject({
  nickname,
  picture: digest.nullable(),
  servers: servers(serverProfile),
});

/**
 * Stored profile, each field replaced by its default when it does not fit. A server
 * whose entry does not fit keeps its own profile: damaged settings never make a server
 * follow the default (profiles.md §4).
 */
const storedProfile = z
  .object({
    nickname: nickname.catch(DEFAULT_SETTINGS.profile.nickname),
    picture: digest.nullable().catch(null),
    servers: servers(serverProfile.catch({ follows: false })).catch({}),
  })
  .catch({ ...DEFAULT_SETTINGS.profile }) as unknown as z.ZodType<ProfileSettings>;

/** A theme id; whether such a theme exists is the renderer's to check, falling back. */
const themeId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
const fontChoice = z
  .string()
  .regex(/^(theme|system|custom:[0-9a-f]{64})$/)
  .transform((value) => value as FontChoice);
const appearanceFields = {
  theme: themeId,
  followSystem: z.boolean(),
  darkTheme: themeId,
  lightTheme: themeId,
  accent: z
    .string()
    .regex(/^#[0-9a-f]{6}$/)
    .nullable(),
  uiFont: fontChoice,
  codeFont: fontChoice,
  textSize: z.number().refine((size) => (TEXT_SIZES as readonly number[]).includes(size)),
  density: z.enum(['theme', 'cozy', 'compact']),
  reduceMotion: z.enum(['system', 'always']),
};
const appearance: z.ZodType<AppearanceSettings> = z.strictObject(appearanceFields);

/** Stored appearance, each field replaced by its default when it does not fit. */
const storedAppearance = z
  .object(
    Object.fromEntries(
      Object.entries(appearanceFields).map(([key, schema]) => [
        key,
        (schema as z.ZodType<unknown>).catch(DEFAULT_APPEARANCE[key as keyof AppearanceSettings]),
      ]),
    ),
  )
  .catch({ ...DEFAULT_APPEARANCE }) as unknown as z.ZodType<AppearanceSettings>;

/** A remembered device: an opaque id and its label, or `null` for "System default". */
const device = z
  .strictObject({
    id: z.string().min(1).max(MAX_DEVICE_ID),
    label: z
      .string()
      .max(MAX_DEVICE_LABEL)
      .regex(/^[^\p{Cc}\p{Cf}]*$/u),
  })
  .nullable();
const devices: z.ZodType<DeviceSettings> = z.strictObject(
  Object.fromEntries(DEVICE_KINDS.map((kind) => [kind, device])) as Record<
    (typeof DEVICE_KINDS)[number],
    typeof device
  >,
);
/** Stored devices, each "System default" when it does not fit. */
const storedDevices = z
  .object(Object.fromEntries(DEVICE_KINDS.map((kind) => [kind, device.catch(null)])))
  .catch({ ...DEFAULT_DEVICES }) as unknown as z.ZodType<DeviceSettings>;

/** `KeyboardEvent.code` values are short ASCII names such as `KeyV` or `Backquote`. */
const keyCode = z.string().refine(isBindableKey, 'not a push-to-talk key');
/** `<server fingerprint>/<member id>`. */
const volumeKey = z.string().regex(/^pc1-[a-z2-7]{1,64}\/[1-9][0-9]{0,15}$/);
const volume = z.number().int().min(MIN_VOLUME).max(MAX_VOLUME);
const volumes = z
  .record(volumeKey, volume)
  .refine((all) => Object.keys(all).length <= MAX_VOLUMES, 'too many volumes');
const voiceFields = {
  inputMode: z.enum(['voiceActivity', 'pushToTalk']),
  pushToTalkKey: keyCode,
  volumes,
};
const voice: z.ZodType<VoiceSettings> = z.strictObject(voiceFields);
/** Stored voice settings, each field its default when it does not fit. */
const storedVoice = z
  .object({
    inputMode: voiceFields.inputMode.catch(DEFAULT_VOICE.inputMode),
    pushToTalkKey: keyCode.catch(DEFAULT_VOICE.pushToTalkKey),
    volumes: volumes.catch(DEFAULT_VOICE.volumes),
  })
  .catch({ ...DEFAULT_VOICE }) as unknown as z.ZodType<VoiceSettings>;

const updates: z.ZodType<UpdateSettings> = z.strictObject({ automatic: z.boolean() });
const storedUpdates = z
  .object({ automatic: z.boolean().catch(DEFAULT_SETTINGS.updates.automatic) })
  .catch({ ...DEFAULT_SETTINGS.updates }) as unknown as z.ZodType<UpdateSettings>;
const window: z.ZodType<WindowSettings> = z.strictObject({ closeToTray: z.boolean() });
const storedWindow = z
  .object({ closeToTray: z.boolean().catch(DEFAULT_SETTINGS.window.closeToTray) })
  .catch({ ...DEFAULT_SETTINGS.window }) as unknown as z.ZodType<WindowSettings>;

/** A change from the renderer: known settings only, each valid in full. */
export const changeSchema: z.ZodType<SettingsUpdate> = z.strictObject({
  locale: locale.exactOptional(),
  appearance: appearance.exactOptional(),
  profile: profile.exactOptional(),
  devices: devices.exactOptional(),
  voice: voice.exactOptional(),
  updates: updates.exactOptional(),
  window: window.exactOptional(),
});

/** Stored settings, each replaced by its default when it is missing or not valid. */
export const storedSchema: z.ZodType<Settings> = z.object({
  locale: locale.catch(DEFAULT_SETTINGS.locale),
  appearance: storedAppearance,
  profile: storedProfile,
  devices: storedDevices,
  voice: storedVoice,
  updates: storedUpdates,
  window: storedWindow,
});
