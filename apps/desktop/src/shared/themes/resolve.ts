// A theme document resolved into a complete theme: every role and setting it leaves out
// comes from the built-in theme of its scheme, or, for a role added later that inherits
// another, from that role in the same theme. So themes written for an older version keep
// working as roles are added (ADR 0011). Its text sizes must still grow, smallest
// first.

import {
  type Density,
  type Radius,
  type Scheme,
  type Theme,
  TYPE_STEPS,
  type TypeStep,
} from './theme';
import { COLOR_GROUPS, type ColorToken, type ThemeColors } from './tokens';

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

type Palette = Record<string, Record<string, string>>;

/**
 * The colours of `input`, and which roles it left out. A missing role comes from `base`,
 * except one that inherits another role (tokens.ts): that takes the other role's value
 * in this theme, once every role it may name is filled in.
 */
function resolveColors(
  input: ThemeInput,
  base: Theme,
): { colors: ThemeColors; inherited: string[] } {
  const inherited: string[] = [];
  const derived: [group: string, role: string, from: string][] = [];
  const own = (input.colors ?? {}) as Readonly<Record<string, Readonly<Record<string, string>>>>;
  const fallback = base.colors as unknown as Palette;
  const colors: Palette = {};
  for (const [group, roles] of Object.entries(COLOR_GROUPS)) {
    colors[group] = {};
    for (const [role, token] of Object.entries(roles) as [string, ColorToken][]) {
      const value = own[group]?.[role];
      if (value === undefined) {
        inherited.push(`${group}.${role}`);
      }
      if (value === undefined && token.inherits !== undefined) {
        derived.push([group, role, token.inherits]);
      } else {
        colors[group][role] = value ?? (fallback[group]?.[role] as string);
      }
    }
  }
  for (const [group, role, from] of derived) {
    const [fromGroup, fromRole] = from.split('.') as [string, string];
    (colors[group] as Record<string, string>)[role] = colors[fromGroup]?.[fromRole] as string;
  }
  return { colors: colors as unknown as ThemeColors, inherited };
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
