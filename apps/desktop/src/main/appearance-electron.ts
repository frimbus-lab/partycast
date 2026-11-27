// The Electron side of themes and fonts: the libraries in the profile, native file
// dialogs over the focused window, and telling every window when either changes.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileFilter } from 'electron';
import { BrowserWindow, dialog, nativeTheme } from 'electron';
import { IpcChannel } from '../shared/api';
import type { AppearanceSettings } from '../shared/settings';
import { chosenTheme } from '../shared/themes/appearance';
import type { Theme } from '../shared/themes/theme';
import { chromeOf, type WindowChrome } from '../shared/window-chrome';
import { type AppearanceHandlers, type AppearancePorts, appearanceHandlers } from './appearance';
import { readBounded } from './bounded-file';
import { FontLibrary } from './fonts/library';
import { BASE_THEMES } from './themes/builtins';
import { ThemeLibrary } from './themes/library';

const FILTERS: Readonly<Record<'theme' | 'font' | 'picture', FileFilter[]>> = {
  theme: [{ name: 'PartyCast theme', extensions: ['json'] }],
  font: [{ name: 'Font', extensions: ['woff2', 'ttf', 'otf'] }],
  picture: [{ name: 'Picture', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
};

/** A file the person picks in a native dialog over the focused window, if any. */
export async function pickOpenFile(kind: keyof typeof FILTERS): Promise<string | undefined> {
  const options = { properties: ['openFile' as const], filters: FILTERS[kind] };
  const parent = BrowserWindow.getFocusedWindow();
  const result = await (parent
    ? dialog.showOpenDialog(parent, options)
    : dialog.showOpenDialog(options));
  return result.canceled ? undefined : result.filePaths[0];
}

export interface Appearance {
  readonly handlers: AppearanceHandlers;
  /** A custom font's file, for the app scheme; only fonts in the library. */
  fontFile(id: string): string | undefined;
  /** The window colours of the theme `appearance` shows now. */
  chrome(appearance: AppearanceSettings): WindowChrome;
  /** The theme `appearance` shows now, for windows the main process opens itself. */
  theme(appearance: AppearanceSettings): Theme;
}

export async function startAppearance(profile: string): Promise<Appearance> {
  const themes = await ThemeLibrary.load(join(profile, 'themes'));
  const fonts = await FontLibrary.load(join(profile, 'fonts'));
  const handlers = appearanceHandlers({
    themes,
    fonts,
    ...fileDialogs(),
    readFile: readBounded,
    writeFile: (path, text) => writeFile(path, text),
    changed: (kind) => {
      const channel = kind === 'themes' ? IpcChannel.themesChanged : IpcChannel.fontsChanged;
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(channel);
      }
    },
  });
  const theme = (appearance: AppearanceSettings) => {
    const list = themes.list().map((entry) => entry.theme);
    return chosenTheme(list, appearance, nativeTheme.shouldUseDarkColors) ?? BASE_THEMES.dark;
  };
  const chrome = (appearance: AppearanceSettings) => chromeOf(theme(appearance).colors);
  return { handlers, chrome, theme, fontFile: (id) => fonts.file(id)?.path };
}

/** Native open and save dialogs, over the focused window when there is one. */
function fileDialogs(): Pick<AppearancePorts, 'pickFile' | 'pickSaveFile'> {
  const window = () => BrowserWindow.getFocusedWindow();
  return {
    pickFile: pickOpenFile,
    pickSaveFile: async (name) => {
      const options = { defaultPath: name, filters: FILTERS.theme };
      const parent = window();
      const result = await (parent
        ? dialog.showSaveDialog(parent, options)
        : dialog.showSaveDialog(options));
      return result.canceled ? undefined : result.filePath;
    },
  };
}
