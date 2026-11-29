// Which theme the settings show, and that theme with the person's tweaks over it: the
// accent, fonts and density. Pure, so the main process (for the window's first colours)
// and the renderer (for everything) agree.

import type { AppearanceSettings } from '../settings';
import { type Hex, onColor, withContrast } from './color';
import { AA_NON_TEXT, AA_TEXT } from './contrast';
import type { Scheme, Theme } from './theme';
import type { ThemeColors } from './tokens';

/** The id of the theme to show, given whether the system prefers dark. */
export function chosenThemeId(appearance: AppearanceSettings, systemDark: boolean): string {
  if (!appearance.followSystem) {
    return appearance.theme;
  }
  return systemDark ? appearance.darkTheme : appearance.lightTheme;
}

/** The theme to show: the chosen one, else the default of the scheme it was meant for. */
export function chosenTheme(
  themes: readonly Theme[],
  appearance: AppearanceSettings,
  systemDark: boolean,
): Theme | undefined {
  const id = chosenThemeId(appearance, systemDark);
  const scheme: Scheme = appearance.followSystem && !systemDark ? 'light' : 'dark';
  return (
    themes.find((theme) => theme.id === id) ??
    themes.find((theme) => theme.id === `partycast-${scheme}`)
  );
}

/** Where accent text sits; the indicator sits on all but the raised ones. */
const TEXT_BACKGROUNDS = ['app', 'rail', 'sidebar', 'main', 'raised'] as const;
const INDICATOR_BACKGROUNDS = ['app', 'rail', 'sidebar', 'main'] as const;

/** `color` adjusted until it contrasts with every one of `backgrounds`. */
function readableOn(color: Hex, backgrounds: readonly Hex[], ratio: number): Hex {
  let result = color;
  for (let round = 0; round < 4; round += 1) {
    for (const background of backgrounds) {
      result = withContrast(result, background, ratio);
    }
  }
  return result;
}

/**
 * `colors` with `accent` as the accent: its fill as given, and the accent text, the
 * indicator and the text on each derived to keep the theme's contrast.
 */
export function withAccent(colors: ThemeColors, accent: Hex): ThemeColors {
  const { background, mention } = colors;
  const backgrounds = TEXT_BACKGROUNDS.map((key) => background[key] as Hex);
  const below = INDICATOR_BACKGROUNDS.map((key) => background[key] as Hex);
  const text = readableOn(
    accent,
    [...backgrounds, mention.surface as Hex, mention.message as Hex],
    AA_TEXT,
  );
  const indicator = readableOn(accent, below, AA_NON_TEXT);
  return {
    ...colors,
    text: { ...colors.text, accent: text, onAccent: onColor(accent) },
    accent: { ...colors.accent, fill: accent, indicator, onIndicator: onColor(indicator) },
    pill: { background: accent, text: onColor(accent) },
  };
}
