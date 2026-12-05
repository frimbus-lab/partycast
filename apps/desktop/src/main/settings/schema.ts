// The schema of the settings, in zod: what a change may contain, and how a stored file is
// read back, where each setting that does not fit falls back to its default alone, so a
// bad value costs that setting, not every setting.

import { z } from 'zod';

import { SHARE_QUALITIES } from '../../shared/capture';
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
  DEFAULT_LAYOUT,
  DEFAULT_NOTICES,
  DEFAULT_SETTINGS,
  DEFAULT_VOICE,
  type FontChoice,
  INPUT_MODES,
  isBindableKey,
  type LayoutSettings,
  MAX_PROFILE_SERVERS,
  MAX_RELEASE_DELAY,
  MAX_SOUND_VOLUME,
  MAX_VOLUME,
  MAX_VOLUMES,
  MIN_VOLUME,
  type NoticeSettings,
  OWN_FIELDS,
  PROFILE_FIELDS,
  type ProfileField,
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
const sent = z.strictObject({
  nickname: nickname.exactOptional(),
  picture: digest.nullable().exactOptional(),
});
/** Profile fields, each listed once. */
export const fieldList = z
  .array(z.enum(PROFILE_FIELDS))
  .refine((fields) => new Set(fields).size === fields.length, 'a field listed twice');
const serverProfile = z.strictObject({ custom: fieldList, sent }) as z.ZodType<ServerProfile>;
const servers = z
  .record(origin, serverProfile)
  .refine((entries) => Object.keys(entries).length <= MAX_PROFILE_SERVERS);
const profile: z.ZodType<ProfileSettings> = z.strictObject({
  nickname,
  picture: digest.nullable(),
  servers,
  unconfirmed: fieldList,
});

/** A server's record as version 5 kept it: following the default, or its own profile. */
export const v5ServerProfile = z.discriminatedUnion('follows', [
  z.strictObject({ follows: z.literal(false) }),
  z.strictObject({
    follows: z.literal(true),
    sent: z.strictObject({ nickname, picture: digest.nullable() }).nullable(),
  }),
]);

/**
 * How each default field is stored, and the version from which a file missing it is taken
 * to have lost it. The picture came within version 4, so a version 4 file from before it
 * is taken to have lost one; it had none, so keeping it changes nothing.
 */
const DEFAULT_FIELDS = {
  nickname: { schema: nickname, since: 1 },
  picture: { schema: digest.nullable(), since: 4 },
} as const;

/** The servers' records as a whole, which also came within version 4; each record apart. */
const SERVERS = {
  schema: z
    .record(origin, z.unknown())
    .refine((entries) => Object.keys(entries).length <= MAX_PROFILE_SERVERS),
  since: 4,
} as const;

/**
 * The default fields a stored profile of `version` lost (ADR 0016): each one there that
 * does not fit, or missing from a version that has it. Losing the servers' records as a
 * whole loses every field, as a server whose picture was its own could then be taken
 * for one that follows the default. One damaged record loses none: that server keeps
 * every field its own.
 */
export function damagedFields(stored: unknown, version: number): ProfileField[] {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return [...PROFILE_FIELDS];
  }
  const fields = stored as Readonly<Record<string, unknown>>;
  const lost = (key: string, { schema, since }: { schema: z.ZodType; since: number }) =>
    key in fields ? !schema.safeParse(fields[key]).success : version >= since;
  if (lost('servers', SERVERS)) {
    return [...PROFILE_FIELDS];
  }
  return PROFILE_FIELDS.filter((field) => lost(field, DEFAULT_FIELDS[field]));
}

/**
 * Stored servers, one at a time: an entry whose origin does not fit is dropped alone, and
 * one whose record does not fit keeps every field its own (profiles.md §4). Past the
 * limit, the rest are dropped.
 */
const storedServers = z
  .record(z.string(), z.unknown())
  .catch({})
  .transform((entries) =>
    Object.fromEntries(
      Object.entries(entries)
        .filter(([key]) => origin.safeParse(key).success)
        .slice(0, MAX_PROFILE_SERVERS)
        .map(([key, record]) => [key, serverProfile.catch(OWN_FIELDS).parse(record)]),
    ),
  );

/**
 * Stored profile, each field replaced by its default when it does not fit. A mark that
 * does not fit leaves every default field waiting to be confirmed (ADR 0016).
 */
const storedProfile = z
  .object({
    nickname: nickname.catch(DEFAULT_SETTINGS.profile.nickname),
    picture: digest.nullable().catch(null),
    servers: storedServers,
    unconfirmed: fieldList.catch([...PROFILE_FIELDS]),
  })
  .catch(() => ({
    nickname: '',
    picture: null,
    servers: {},
    unconfirmed: [...PROFILE_FIELDS],
  })) as unknown as z.ZodType<ProfileSettings>;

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
  inputMode: z.enum(INPUT_MODES),
  pushToTalkKey: keyCode,
  releaseDelay: z.number().int().min(0).max(MAX_RELEASE_DELAY),
  volumes,
  shareQuality: z.enum(SHARE_QUALITIES),
  sounds: z.boolean(),
  soundVolume: z.number().int().min(0).max(MAX_SOUND_VOLUME),
  cameraBlur: z.boolean(),
};
const voice: z.ZodType<VoiceSettings> = z.strictObject(voiceFields);
/** Stored voice settings, each field its default when it does not fit. */
const storedVoice = z
  .object({
    inputMode: voiceFields.inputMode.catch(DEFAULT_VOICE.inputMode),
    pushToTalkKey: keyCode.catch(DEFAULT_VOICE.pushToTalkKey),
    releaseDelay: voiceFields.releaseDelay.catch(DEFAULT_VOICE.releaseDelay),
    volumes: volumes.catch(DEFAULT_VOICE.volumes),
    shareQuality: voiceFields.shareQuality.catch(DEFAULT_VOICE.shareQuality),
    sounds: voiceFields.sounds.catch(DEFAULT_VOICE.sounds),
    soundVolume: voiceFields.soundVolume.catch(DEFAULT_VOICE.soundVolume),
    cameraBlur: voiceFields.cameraBlur.catch(DEFAULT_VOICE.cameraBlur),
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

/** Origins, each listed once, as many as servers can have profiles. */
const origins = z
  .array(origin)
  .max(MAX_PROFILE_SERVERS)
  .refine((list) => new Set(list).size === list.length, 'an origin listed twice');
const layout: z.ZodType<LayoutSettings> = z.strictObject({ membersHidden: origins });
/** Stored layout: an origin that does not fit is dropped alone, and so are repeats. */
const storedLayout = z
  .object({
    membersHidden: z
      .array(z.unknown())
      .catch([])
      .transform((list) => [
        ...new Set(list.filter((item): item is string => origin.safeParse(item).success)),
      ])
      .transform((list) => list.slice(0, MAX_PROFILE_SERVERS)),
  })
  .catch(() => ({
    membersHidden: [...DEFAULT_LAYOUT.membersHidden],
  })) as unknown as z.ZodType<LayoutSettings>;

const notices: z.ZodType<NoticeSettings> = z.strictObject({ identityDismissed: z.boolean() });
/** Stored notices: one missing, as before notices were kept, has not been dismissed. */
const storedNotices = z
  .object({ identityDismissed: z.boolean().catch(DEFAULT_NOTICES.identityDismissed) })
  .catch({ ...DEFAULT_NOTICES }) as unknown as z.ZodType<NoticeSettings>;

/** A change from the renderer: known settings only, each valid in full. */
export const changeSchema: z.ZodType<SettingsUpdate> = z.strictObject({
  locale: locale.exactOptional(),
  appearance: appearance.exactOptional(),
  profile: profile.exactOptional(),
  devices: devices.exactOptional(),
  voice: voice.exactOptional(),
  updates: updates.exactOptional(),
  window: window.exactOptional(),
  layout: layout.exactOptional(),
  notices: notices.exactOptional(),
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
  layout: storedLayout,
  notices: storedNotices,
});
