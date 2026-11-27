// The schema of the settings, in zod: what a change may contain, and how a stored file is
// read back, where each setting that does not fit falls back to its default alone, so a
// bad value costs that setting, not every setting.

import { z } from 'zod';

import { LOCALES } from '../../shared/locale';
import { checkNickname, MAX_NICKNAME_LENGTH } from '../../shared/nickname';
import {
  DEFAULT_SETTINGS,
  type Settings,
  type SettingsUpdate,
  THEME_CHOICES,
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
const theme = z.enum(THEME_CHOICES);
const profile = z.strictObject({ nickname });

/** A change from the renderer: known settings only, each valid in full. */
export const changeSchema: z.ZodType<SettingsUpdate> = z.strictObject({
  locale: locale.exactOptional(),
  theme: theme.exactOptional(),
  profile: profile.exactOptional(),
});

/** Stored settings, each replaced by its default when it is missing or not valid. */
export const storedSchema: z.ZodType<Settings> = z.object({
  locale: locale.catch(DEFAULT_SETTINGS.locale),
  theme: theme.catch(DEFAULT_SETTINGS.theme),
  profile: z
    .object({ nickname: nickname.catch(DEFAULT_SETTINGS.profile.nickname) })
    .catch(DEFAULT_SETTINGS.profile),
});
