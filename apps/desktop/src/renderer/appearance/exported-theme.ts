// The theme as the person sees it, as a theme document to export: the chosen theme with
// their accent, fonts and density written in. With any tweak it gets its own id and
// name, so importing it never replaces the theme it came from.

import type { CustomFont } from '../../shared/fonts';
import type { AppearanceSettings } from '../../shared/settings';
import type { Theme } from '../../shared/themes/theme';
import { effectiveColors, families } from './variables';

/** A file names a custom font by its own family, which another device may have. */
const byName = (font: CustomFont) => font.family;

export function exportedTheme(
  theme: Theme,
  appearance: AppearanceSettings,
  fonts: readonly CustomFont[],
): Theme {
  const tweaked =
    appearance.accent !== null ||
    appearance.uiFont !== 'theme' ||
    appearance.codeFont !== 'theme' ||
    appearance.density !== 'theme';
  return {
    ...theme,
    ...(tweaked
      ? { id: `${theme.id.slice(0, 40)}-custom`, name: `${theme.name.slice(0, 40)} custom` }
      : {}),
    colors: effectiveColors(theme, appearance),
    fonts: {
      ui: families('ui', appearance.uiFont, theme, fonts, byName),
      code: families('code', appearance.codeFont, theme, fonts, byName),
    },
    density: appearance.density === 'theme' ? theme.density : appearance.density,
  };
}
