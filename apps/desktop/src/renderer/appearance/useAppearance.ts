// Applies the chosen theme and the person's tweaks to the page before it paints: the
// custom properties, the scheme, density and motion, the text size, the custom fonts in
// use, and the window colours for the native title bar buttons.

import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';

import type { DesktopApi } from '../../shared/api';
import { fontUrl } from '../../shared/fonts';
import type { AppearanceSettings } from '../../shared/settings';
import { chosenTheme } from '../../shared/themes/appearance';
import { BASE_THEMES } from '../../shared/themes/builtin-files';
import type { Theme } from '../../shared/themes/theme';
import { chromeOf } from '../../shared/window-chrome';
import type { AppearanceClient } from './appearance-client';
import { appearanceVariables, customFamily, customFont, effectiveColors } from './variables';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Whether the system prefers dark, following its changes. */
export function useSystemDark(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia?.(DARK_QUERY);
      query?.addEventListener('change', listener);
      return () => query?.removeEventListener('change', listener);
    },
    () => window.matchMedia?.(DARK_QUERY).matches ?? true,
  );
}

/** The theme `appearance` shows now; PartyCast Dark until the themes load. */
export function useChosenTheme(client: AppearanceClient, appearance: AppearanceSettings) {
  const library = useSyncExternalStore(client.subscribe, client.get);
  const systemDark = useSystemDark();
  const themes = library.themes.map((entry) => entry.theme);
  // Without the list (it failed to load), PartyCast Dark still paints the app.
  return { theme: chosenTheme(themes, appearance, systemDark) ?? BASE_THEMES.dark, library };
}

export function applyAppearance(
  root: HTMLElement,
  theme: Theme,
  appearance: AppearanceSettings,
  fonts: Parameters<typeof appearanceVariables>[2],
): void {
  for (const [name, value] of Object.entries(appearanceVariables(theme, appearance, fonts))) {
    root.style.setProperty(name, value);
  }
  root.style.fontSize = `${appearance.textSize}%`;
  root.dataset.theme = theme.scheme;
  root.dataset.density = appearance.density === 'theme' ? theme.density : appearance.density;
  if (appearance.reduceMotion === 'always') {
    root.dataset.reduceMotion = '';
  } else {
    delete root.dataset.reduceMotion;
  }
}

export function useAppearance(
  bridge: DesktopApi,
  client: AppearanceClient,
  appearance: AppearanceSettings,
): void {
  const { theme, library } = useChosenTheme(client, appearance);
  useLayoutEffect(() => {
    applyAppearance(document.documentElement, theme, appearance, library.fonts);
  }, [theme, appearance, library.fonts]);
  useCustomFonts(appearance, library.fonts);
  useEffect(() => {
    bridge.window
      .setChrome(chromeOf(effectiveColors(theme, appearance)))
      .catch((error: unknown) => {
        console.warn('Could not recolour the window', error);
      });
  }, [bridge, theme, appearance]);
}

/** Registers the custom fonts the settings use, from the app scheme only. */
function useCustomFonts(appearance: AppearanceSettings, fonts: Parameters<typeof customFont>[1]) {
  useEffect(() => {
    if (typeof FontFace === 'undefined') {
      return;
    }
    for (const choice of [appearance.uiFont, appearance.codeFont]) {
      const font = customFont(choice, fonts);
      if (font && ![...document.fonts].some((face) => face.family === customFamily(font))) {
        const face = new FontFace(customFamily(font), `url("${fontUrl(font)}")`);
        document.fonts.add(face);
        face.load().catch((error: unknown) => console.warn('Could not load a custom font', error));
      }
    }
  }, [appearance.uiFont, appearance.codeFont, fonts]);
}
