// The theme and font calls the renderer makes over IPC. The renderer never names a file:
// the main process asks the person with a native dialog, reads at most the size limit,
// and checks every file before keeping it. A theme to export is checked like an imported
// one, so nothing but a valid theme document is ever written.

import type { contract } from '../shared/api';
import type { HandlersOf } from '../shared/bridge-contract';
import type { FontImport } from '../shared/fonts';
import type { ThemeImport } from '../shared/themes/theme';
import { MAX_FONT_BYTES } from './fonts/font-file';
import type { FontLibrary } from './fonts/library';
import { BASE_THEMES } from './themes/builtins';
import { exportText, type ThemeLibrary } from './themes/library';
import { checkThemeValue, MAX_THEME_BYTES } from './themes/validate';

export interface AppearancePorts {
  readonly themes: ThemeLibrary;
  readonly fonts: FontLibrary;
  /** A file the person picks to open, or `undefined` if they cancel. */
  pickFile(kind: 'theme' | 'font'): Promise<string | undefined>;
  /** Where the person saves `name`, or `undefined` if they cancel. */
  pickSaveFile(name: string): Promise<string | undefined>;
  /** The file's bytes, or `tooLarge` past `maxBytes`, without reading more. */
  readFile(path: string, maxBytes: number): Promise<Uint8Array | 'tooLarge'>;
  writeFile(path: string, text: string): Promise<void>;
  /** Tells the main window the themes or fonts changed. */
  changed(kind: 'themes' | 'fonts'): void;
}

/** The handlers of `window.partycast.themes` and `window.partycast.fonts`. */
export type AppearanceHandlers = ReturnType<typeof appearanceHandlers>;

export function appearanceHandlers(ports: AppearancePorts) {
  const after =
    <T>(kind: 'themes' | 'fonts', changed: (result: T) => boolean) =>
    (result: T) => {
      if (changed(result)) {
        ports.changed(kind);
      }
      return result;
    };
  const themes = {
    list: () => ports.themes.list(),
    import: () => importTheme(ports).then(after('themes', (result) => result.ok)),
    export: (theme) => exportTheme(ports, theme),
    remove: (id) => ports.themes.remove(id).then(after('themes', (removed: boolean) => removed)),
  } satisfies HandlersOf<(typeof contract)['themes']>;
  const fonts = {
    list: () => ports.fonts.list(),
    import: () => importFont(ports).then(after('fonts', (result) => result.ok)),
    remove: (id) => ports.fonts.remove(id).then(after('fonts', (removed: boolean) => removed)),
  } satisfies HandlersOf<(typeof contract)['fonts']>;
  return { themes, fonts };
}

async function importTheme(ports: AppearancePorts): Promise<ThemeImport> {
  const path = await ports.pickFile('theme');
  if (!path) {
    return { ok: false, cancelled: true };
  }
  const bytes = await ports.readFile(path, MAX_THEME_BYTES);
  if (bytes === 'tooLarge') {
    return { ok: false, errors: [`The file is larger than ${MAX_THEME_BYTES / 1024} KiB.`] };
  }
  const check = await ports.themes.import(new TextDecoder().decode(bytes));
  return check.ok
    ? { ok: true, theme: check.theme, inherited: check.inherited.length, contrast: check.contrast }
    : check;
}

async function exportTheme(ports: AppearancePorts, value: unknown): Promise<boolean> {
  const check = checkThemeValue(value, BASE_THEMES);
  if (!check.ok) {
    throw new TypeError('Not a valid theme');
  }
  const path = await ports.pickSaveFile(`${check.theme.id}.json`);
  if (!path) {
    return false;
  }
  await ports.writeFile(path, exportText(check.theme));
  return true;
}

async function importFont(ports: AppearancePorts): Promise<FontImport> {
  const path = await ports.pickFile('font');
  if (!path) {
    return { ok: false, problem: 'cancelled' };
  }
  const bytes = await ports.readFile(path, MAX_FONT_BYTES);
  return bytes === 'tooLarge' ? { ok: false, problem: 'tooLarge' } : ports.fonts.add(bytes);
}
