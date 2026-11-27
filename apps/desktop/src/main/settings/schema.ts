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
import {
  type AppearanceSettings,
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  type FontChoice,
  type Settings,
  type SettingsUpdate,
  TEXT_SIZES,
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
const profile = z.strictObject({ nickname });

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

/** A change from the renderer: known settings only, each valid in full. */
export const changeSchema: z.ZodType<SettingsUpdate> = z.strictObject({
  locale: locale.exactOptional(),
  appearance: appearance.exactOptional(),
  profile: profile.exactOptional(),
  devices: devices.exactOptional(),
});

/** Stored settings, each replaced by its default when it is missing or not valid. */
export const storedSchema: z.ZodType<Settings> = z.object({
  locale: locale.catch(DEFAULT_SETTINGS.locale),
  appearance: storedAppearance,
  profile: z
    .object({ nickname: nickname.catch(DEFAULT_SETTINGS.profile.nickname) })
    .catch(DEFAULT_SETTINGS.profile),
  devices: storedDevices,
});
