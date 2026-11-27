// A theme (ADR 0011): typed design tokens, never CSS. A theme document as written may
// leave out roles and settings; resolved against the built-in theme of its scheme, it
// becomes a `Theme`, complete and normalized, which is all the renderer ever applies.

import type { ThemeColors } from './tokens';

/** The version of the theme format this build reads and writes. */
export const THEME_FORMAT = 1;

export type Scheme = 'dark' | 'light';
export type Density = 'cozy' | 'compact';

export const TYPE_STEPS = ['xs', 'sm', 'md', 'lg', 'xl'] as const;
export type TypeStep = (typeof TYPE_STEPS)[number];

export const RADII = ['sm', 'md', 'lg'] as const;
export type Radius = (typeof RADII)[number];

export interface ThemeFonts {
  /** Font family names, in order of preference; generic families such as `sans-serif` too. */
  readonly ui: readonly string[];
  readonly code: readonly string[];
}

/** A complete, validated theme. */
export interface Theme {
  readonly format: typeof THEME_FORMAT;
  /** Lower-case letters, digits and hyphens; built-in themes are `partycast-…` and others. */
  readonly id: string;
  readonly name: string;
  readonly scheme: Scheme;
  readonly author?: string;
  /** Where its colours come from and their license, for themes based on others. */
  readonly credit?: string;
  readonly colors: ThemeColors;
  readonly fonts: ThemeFonts;
  /** Text sizes in rem, smallest first. */
  readonly type: Readonly<Record<TypeStep, number>>;
  readonly density: Density;
  /** Corner radii in pixels. */
  readonly radii: Readonly<Record<Radius, number>>;
}

export interface ThemeSummary {
  readonly theme: Theme;
  /** Shipped with the app, so it cannot be removed. */
  readonly builtIn: boolean;
}

/** Generic font families a theme may name without quotes. */
export const GENERIC_FAMILIES = [
  'serif',
  'sans-serif',
  'monospace',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
] as const;

/** A contrast rule an imported theme misses: roles as `group.role`, and the ratios. */
export interface ContrastWarning {
  readonly foreground: string;
  readonly background: string;
  readonly ratio: number;
  readonly actual: number;
}

export type ThemeImport =
  | {
      readonly ok: true;
      readonly theme: Theme;
      /** How many roles came from the built-in theme of its scheme. */
      readonly inherited: number;
      readonly contrast: readonly ContrastWarning[];
    }
  | { readonly ok: false; readonly errors: readonly string[] }
  | { readonly ok: false; readonly cancelled: true };
