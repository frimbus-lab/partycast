// A theme document resolved into a complete theme: every role and setting it leaves out
// comes from the built-in theme of its scheme, so themes written for an older version
// keep working as roles are added (ADR 0011). Its text sizes must still grow, smallest
// first.

import {
  type Density,
  type Radius,
  type Scheme,
  type Theme,
  TYPE_STEPS,
  type TypeStep,
} from './theme';
import { COLOR_GROUPS, type ColorGroup, type ThemeColors } from './tokens';

type Partial2<T> = { readonly [K in keyof T]?: { readonly [R in keyof T[K]]?: string } };

/** A validated theme document: what the schema leaves, before defaults. */
export interface ThemeInput {
  readonly id: string;
  readonly name: string;
  readonly scheme: Scheme;
  readonly author?: string;
  readonly credit?: string;
  readonly colors?: Partial2<ThemeColors>;
  readonly fonts?: { readonly ui?: readonly string[]; readonly code?: readonly string[] };
  readonly type?: { readonly [K in TypeStep]?: number };
  readonly density?: Density;
  readonly radii?: { readonly [K in Radius]?: number };
}

export interface Resolved {
  readonly theme: Theme;
  /** Roles the document left out, as `group.role`, filled from the base theme. */
  readonly inherited: readonly string[];
}

export class ThemeOrderError extends Error {}

/** The colours of `input`, each missing role from `base`, and which roles were missing. */
function resolveColors(
  input: ThemeInput,
  base: Theme,
): { colors: ThemeColors; inherited: string[] } {
  const inherited: string[] = [];
  const colors = Object.fromEntries(
    Object.entries(COLOR_GROUPS).map(([group, roles]) => {
      const own = input.colors?.[group as ColorGroup] as
        | Readonly<Record<string, string>>
        | undefined;
      const fallback = base.colors[group as ColorGroup] as Readonly<Record<string, string>>;
      const entries = Object.keys(roles).map((role) => {
        if (own?.[role] === undefined) {
          inherited.push(`${group}.${role}`);
        }
        return [role, own?.[role] ?? fallback[role]];
      });
      return [group, Object.fromEntries(entries)];
    }),
  ) as unknown as ThemeColors;
  return { colors, inherited };
}

export function resolveTheme(input: ThemeInput, base: Theme): Resolved {
  const { colors, inherited } = resolveColors(input, base);
  const type = { ...base.type, ...input.type };
  const sizes = TYPE_STEPS.map((step) => type[step]);
  if (sizes.some((size, index) => index > 0 && size <= (sizes[index - 1] ?? 0))) {
    throw new ThemeOrderError(`Text sizes must grow: ${TYPE_STEPS.join(' < ')}`);
  }
  const theme: Theme = {
    format: base.format,
    id: input.id,
    name: input.name,
    scheme: input.scheme,
    ...(input.author === undefined ? {} : { author: input.author }),
    ...(input.credit === undefined ? {} : { credit: input.credit }),
    colors,
    fonts: { ...base.fonts, ...input.fonts },
    type,
    density: input.density ?? base.density,
    radii: { ...base.radii, ...input.radii },
  };
  return { theme, inherited };
}
