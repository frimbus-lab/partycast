// The themes this device has: the built-in ones, and those the person imported, each
// kept resolved and normalized as `themes/<id>.json` in the profile, owner-only. An
// imported theme with the id of another imported theme replaces it; one with the id of a
// built-in theme is refused, so the built-ins always stay as they ship.

import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { Theme, ThemeSummary } from '../../shared/themes/theme';
import { readOptionalFile, writePrivateFile } from '../private-file';
import { Serial } from '../serial';
import { BASE_THEMES, BUILT_IN_THEMES } from './builtins';
import { checkTheme, type ThemeCheck } from './validate';

/** At most this many imported themes are kept. */
export const MAX_THEMES = 100;

/** Where exported theme files point editors for the schema. */
export const THEME_SCHEMA_URL =
  'https://raw.githubusercontent.com/frimbus-lab/partycast/main/docs/theme.schema.json';

export class ThemeLibrary {
  private readonly serial = new Serial();

  private constructor(
    private readonly directory: string,
    private imported: readonly Theme[],
  ) {}

  /** Reads the imported themes; a file that no longer checks out is skipped. */
  static async load(directory: string): Promise<ThemeLibrary> {
    const names = await readdir(directory).catch(() => [] as string[]);
    const themes: Theme[] = [];
    for (const name of names.filter((file) => file.endsWith('.json')).sort()) {
      const theme = await readStoredTheme(join(directory, name));
      if (theme) {
        themes.push(theme);
      } else {
        console.warn(`Skipping the theme file ${name}`);
      }
    }
    return new ThemeLibrary(directory, themes);
  }

  list(): ThemeSummary[] {
    return [
      ...BUILT_IN_THEMES.map((theme) => ({ theme, builtIn: true })),
      ...this.imported.map((theme) => ({ theme, builtIn: false })),
    ];
  }

  /** Checks a theme file's text and keeps it if it is valid; contrast only warns. */
  import(text: string): Promise<ThemeCheck> {
    return this.serial.run(() => this.store(text));
  }

  remove(id: unknown): Promise<boolean> {
    return this.serial.run(async () => {
      const theme = this.imported.find((entry) => entry.id === id);
      if (!theme) {
        return false;
      }
      await rm(join(this.directory, `${theme.id}.json`), { force: true });
      this.imported = this.imported.filter((entry) => entry !== theme);
      return true;
    });
  }

  private async store(text: string): Promise<ThemeCheck> {
    const check = checkTheme(text, BASE_THEMES);
    if (!check.ok) {
      return check;
    }
    const { id } = check.theme;
    if (isBuiltIn(id)) {
      return { ok: false, errors: [`id: "${id}" is a built-in theme; give yours another id`] };
    }
    const others = this.imported.filter((theme) => theme.id !== id);
    if (others.length >= MAX_THEMES) {
      return { ok: false, errors: [`At most ${MAX_THEMES} themes can be imported`] };
    }
    await writePrivateFile(join(this.directory, `${id}.json`), exportText(check.theme));
    this.imported = [...others, check.theme];
    return check;
  }
}

/** A stored theme, if its file can be read and still checks out; never throws. */
async function readStoredTheme(file: string): Promise<Theme | undefined> {
  try {
    const check = checkTheme((await readOptionalFile(file)) ?? '', BASE_THEMES);
    return check.ok && !isBuiltIn(check.theme.id) ? check.theme : undefined;
  } catch (error) {
    console.warn('Could not read a theme file', error);
    return undefined;
  }
}

function isBuiltIn(id: string): boolean {
  return BUILT_IN_THEMES.some((theme) => theme.id === id);
}

/** A theme as a file: every role and setting written out, with the schema to check it. */
export function exportText(theme: Theme): string {
  return `${JSON.stringify({ $schema: THEME_SCHEMA_URL, ...theme }, null, 2)}\n`;
}
