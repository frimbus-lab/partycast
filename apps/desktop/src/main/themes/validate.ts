// Reading a theme file: JSON, then the schema, then resolution against the built-in
// theme of its scheme. Malformed files get errors that say where and what; contrast
// problems are warnings, never a refusal (ADR 0011).

import type { z } from 'zod';

import { type ContrastProblem, contrastProblems } from '../../shared/themes/contrast';
import { resolveTheme, ThemeOrderError } from '../../shared/themes/resolve';
import type { Scheme, Theme } from '../../shared/themes/theme';
import { themeDocumentSchema } from './schema';

/** A theme file is at most this many bytes. */
export const MAX_THEME_BYTES = 64 * 1024;

export type ThemeCheck =
  | {
      readonly ok: true;
      readonly theme: Theme;
      /** Roles the file left out, taken from the built-in theme of its scheme. */
      readonly inherited: readonly string[];
      readonly contrast: readonly ContrastProblem[];
    }
  | { readonly ok: false; readonly errors: readonly string[] };

export function checkTheme(text: string, bases: Readonly<Record<Scheme, Theme>>): ThemeCheck {
  if (text.length > MAX_THEME_BYTES) {
    return { ok: false, errors: [`The file is larger than ${MAX_THEME_BYTES / 1024} KiB.`] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`Not JSON: ${(error as Error).message}`] };
  }
  return checkThemeValue(value, bases);
}

export function checkThemeValue(
  value: unknown,
  bases: Readonly<Record<Scheme, Theme>>,
): ThemeCheck {
  const parsed = themeDocumentSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map(describeIssue) };
  }
  try {
    const { theme, inherited } = resolveTheme(parsed.data, bases[parsed.data.scheme]);
    return { ok: true, theme, inherited, contrast: contrastProblems(theme.colors) };
  } catch (error) {
    if (error instanceof ThemeOrderError) {
      return { ok: false, errors: [`type: ${error.message}`] };
    }
    throw error;
  }
}

/** `colors.text.normal: a colour: #rrggbb, #rgb or rgb(r, g, b)`. */
function describeIssue(issue: z.core.$ZodIssue): string {
  const where = issue.path.length > 0 ? issue.path.join('.') : 'the theme';
  if (issue.code === 'unrecognized_keys') {
    return `${where}: unknown ${issue.keys.length === 1 ? 'key' : 'keys'} ${issue.keys.join(', ')}`;
  }
  return `${where}: ${issue.message}`;
}
