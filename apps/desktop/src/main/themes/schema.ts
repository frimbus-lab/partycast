// The schema of a theme document, in zod. Values are typed and normalized: colours are
// parsed into `#rrggbb`, fonts are family names, sizes are bounded numbers. Nothing in a
// theme is CSS, so it cannot carry `url()`, selectors or script. Every role and setting
// may be left out; resolve.ts fills them in from the built-in theme of the same scheme.
// `mise run theme:schema` writes docs/theme.schema.json from this.

import { z } from 'zod';

import { FAMILY_PATTERN } from '../../shared/fonts';
import { parseColor } from '../../shared/themes/color';
import { RADII, THEME_FORMAT, TYPE_STEPS } from '../../shared/themes/theme';
import { COLOR_GROUPS } from '../../shared/themes/tokens';

const COLOR_PATTERN =
  '^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|rgb\\(\\s*\\d{1,3}\\s*[, ]\\s*\\d{1,3}\\s*[, ]\\s*\\d{1,3}\\s*\\))$';

/** `#rrggbb`, `#rgb` or `rgb(r, g, b)`; stored as `#rrggbb`. */
export const colorSchema = z
  .string()
  .regex(new RegExp(COLOR_PATTERN), {
    message: 'a colour: #rrggbb, #rgb or rgb(r, g, b)',
    abort: true,
  })
  .refine((value) => parseColor(value) !== undefined, 'rgb() channels go up to 255')
  .transform((value) => parseColor(value) as string);

/** A font family name: letters, digits, spaces, hyphens and underscores; no quotes or CSS. */
export const familySchema = z
  .string()
  .regex(FAMILY_PATTERN, 'a font family name, without quotes or CSS')
  .transform((value) => value.trim().replace(/\s+/g, ' '));

/**
 * A theme id, which names its file: lower-case letters, digits and hyphens, and never a
 * name Windows reserves for devices (`con`, `nul`, `com1` and the like).
 */
const THEME_ID = /^(?!(con|prn|aux|nul|com[1-9]|lpt[1-9])$)[a-z0-9][a-z0-9-]{0,47}$/;

/** Plain text shown to people: no control characters. */
const label = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u, 'plain text, without control or format characters');

const colorsSchema = z.strictObject(
  Object.fromEntries(
    Object.entries(COLOR_GROUPS).map(([group, roles]) => [
      group,
      z
        .strictObject(
          Object.fromEntries(
            Object.entries(roles).map(([role, token]) => [
              role,
              colorSchema.exactOptional().meta({ description: token.description }),
            ]),
          ),
        )
        .exactOptional(),
    ]),
  ),
);

const rem = (min: number, max: number) => z.number().min(min).max(max);

const typeSchema = z
  .strictObject({
    xs: rem(0.6, 1).exactOptional(),
    sm: rem(0.7, 1.1).exactOptional(),
    md: rem(0.8, 1.3).exactOptional(),
    lg: rem(1, 1.8).exactOptional(),
    xl: rem(1.4, 3).exactOptional(),
  })
  .meta({ description: `Text sizes in rem, ${TYPE_STEPS.join(' < ')}.` });

const radiusSchema = z
  .strictObject({
    sm: z.int().min(0).max(12).exactOptional(),
    md: z.int().min(0).max(20).exactOptional(),
    lg: z.int().min(0).max(32).exactOptional(),
  })
  .meta({ description: `Corner radii in pixels: ${RADII.join(', ')}.` });

export const themeDocumentSchema = z
  .strictObject({
    $schema: z.string().max(200).exactOptional(),
    format: z.literal(THEME_FORMAT),
    id: z
      .string()
      .regex(THEME_ID, 'lower-case letters, digits and hyphens, up to 48, not a reserved name'),
    name: label(48),
    scheme: z.enum(['dark', 'light']),
    author: label(80).exactOptional(),
    credit: label(200).exactOptional(),
    colors: colorsSchema.exactOptional(),
    fonts: z
      .strictObject({
        ui: z.array(familySchema).min(1).max(8).exactOptional(),
        code: z.array(familySchema).min(1).max(8).exactOptional(),
      })
      .exactOptional(),
    type: typeSchema.exactOptional(),
    density: z.enum(['cozy', 'compact']).exactOptional(),
    radii: radiusSchema.exactOptional(),
  })
  .meta({ title: 'PartyCast theme', description: 'A PartyCast theme: design tokens, not CSS.' });

export type ThemeDocument = z.output<typeof themeDocumentSchema>;
