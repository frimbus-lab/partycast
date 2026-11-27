// A theme and the person's tweaks as CSS custom properties, the only way a theme reaches
// the page (ADR 0011): every value comes from a validated theme or setting (colours as
// `#rrggbb`, fonts as checked family names, sizes as numbers), never from theme text.

import type { CustomFont } from '../../shared/fonts';
import type { AppearanceSettings, FontChoice } from '../../shared/settings';
import { withAccent } from '../../shared/themes/appearance';
import type { Hex } from '../../shared/themes/color';
import { GENERIC_FAMILIES, RADII, type Theme, TYPE_STEPS } from '../../shared/themes/theme';
import { colorRoles } from '../../shared/themes/tokens';

const GENERIC = new Set<string>(GENERIC_FAMILIES);

/** A family list as CSS: generic families bare, the rest in double quotes. */
export function fontStack(families: readonly string[]): string {
  return families.map((family) => (GENERIC.has(family) ? family : `"${family}"`)).join(', ');
}

/** The family name a custom font is registered under, unique to its file. */
export function customFamily(font: CustomFont): string {
  return `pcfont-${font.id.slice(0, 16)}`;
}

/** The custom font a choice names, if it is in the list. */
export function customFont(
  choice: FontChoice,
  fonts: readonly CustomFont[],
): CustomFont | undefined {
  return choice.startsWith('custom:')
    ? fonts.find((font) => `custom:${font.id}` === choice)
    : undefined;
}

const SYSTEM = { ui: ['system-ui', 'sans-serif'], code: ['ui-monospace', 'monospace'] };

/** Families a theme document allows for one kind of font. */
const MAX_FAMILIES = 8;

/**
 * The families for `kind` under `choice`: a custom font (named by `nameOf`) before the
 * theme's own, the system's, or the theme's.
 */
export function families(
  kind: 'ui' | 'code',
  choice: FontChoice,
  theme: Theme,
  fonts: readonly CustomFont[],
  nameOf: (font: CustomFont) => string = customFamily,
): readonly string[] {
  const custom = customFont(choice, fonts);
  if (custom) {
    return [nameOf(custom), ...theme.fonts[kind]].slice(0, MAX_FAMILIES);
  }
  return choice === 'system' ? SYSTEM[kind] : theme.fonts[kind];
}

/** The glow under the first-run stage: the accent, faintly, in dark themes only. */
function glow(theme: Theme, accent: Hex): string {
  if (theme.scheme === 'light') {
    return 'transparent';
  }
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(accent.slice(at, at + 2), 16));
  return `rgb(${r} ${g} ${b} / 12%)`;
}

/** Every custom property the page takes from `theme` with `appearance` over it. */
export function appearanceVariables(
  theme: Theme,
  appearance: AppearanceSettings,
  fonts: readonly CustomFont[],
): Record<string, string> {
  const colors = effectiveColors(theme, appearance);
  const variables: Record<string, string> = {};
  for (const [group, role, token] of colorRoles()) {
    variables[`--color-${token.css}`] =
      (colors[group] as Readonly<Record<string, string>>)[role] ?? '';
  }
  for (const step of TYPE_STEPS) {
    variables[`--text-${step}`] = `${theme.type[step]}rem`;
  }
  for (const radius of RADII) {
    variables[`--radius-${radius}`] = `${theme.radii[radius]}px`;
  }
  variables['--font-body'] =
    `${fontStack(families('ui', appearance.uiFont, theme, fonts))}, var(--font-emoji)`;
  variables['--font-mono'] = fontStack(families('code', appearance.codeFont, theme, fonts));
  variables['--glow'] = glow(theme, colors.accent.fill as Hex);
  return variables;
}

/** The colours `appearance` gives `theme`, accent included. */
export function effectiveColors(theme: Theme, appearance: AppearanceSettings) {
  return appearance.accent ? withAccent(theme.colors, appearance.accent as Hex) : theme.colors;
}
