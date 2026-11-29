// Which theme the settings show, and that theme with the person's tweaks over it: the
// accent, fonts and density. Pure, so the main process (for the window's first colours)
// and the renderer (for everything) agree.

import { type AppearanceSettings, DEFAULT_APPEARANCE } from '../settings';
import { contrast, type Hex, mix, onColor, withContrast } from './color';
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

/** The theme new installs show for `scheme`: PartyCast Classic, or PartyCast Light. */
export function defaultThemeId(scheme: Scheme): string {
  return scheme === 'dark' ? DEFAULT_APPEARANCE.darkTheme : DEFAULT_APPEARANCE.lightTheme;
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
    themes.find((theme) => theme.id === defaultThemeId(scheme))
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

/** How much of the accent tints the soft accent behind chosen rows. */
const SOFT_TINT = 0.18;

/**
 * The soft accent for `accent`: the raised background with a little of it, as long as
 * the text, errors and focus ring shown on it stay readable; else the theme's own.
 */
function softAccent(colors: ThemeColors, accent: Hex): Hex {
  const soft = mix(colors.background.raised as Hex, accent, SOFT_TINT);
  const shown = [colors.text.normal, colors.text.muted, colors.status.danger] as Hex[];
  const readable =
    shown.every((color) => contrast(color, soft) >= AA_TEXT) &&
    contrast(colors.accent.focus as Hex, soft) >= AA_NON_TEXT;
  return readable ? soft : (colors.accent.soft as Hex);
}

/**
 * `colors` with `accent` as the accent: its fill as given, the soft accent tinted by it,
 * and the accent text, the indicator and the text on each derived to keep the theme's
 * contrast, on the soft accent too.
 */
export function withAccent(colors: ThemeColors, accent: Hex): ThemeColors {
  const { background, mention } = colors;
  const soft = softAccent(colors, accent);
  const backgrounds = [...TEXT_BACKGROUNDS.map((key) => background[key] as Hex), soft];
  const below = [...INDICATOR_BACKGROUNDS.map((key) => background[key] as Hex), soft];
  const text = readableOn(
    accent,
    [...backgrounds, mention.surface as Hex, mention.message as Hex],
    AA_TEXT,
  );
  const indicator = readableOn(accent, below, AA_NON_TEXT);
  return {
    ...colors,
    text: { ...colors.text, accent: text, onAccent: onColor(accent) },
    accent: { ...colors.accent, fill: accent, indicator, onIndicator: onColor(indicator), soft },
    pill: { background: accent, text: onColor(accent) },
  };
}
