// The built-in themes, checked like any imported theme; a file that does not check out
// stops the app (and its tests), so none ships broken.

import { BASE_THEMES, BUILT_IN_FILES } from '../../shared/themes/builtin-files';
import type { Theme } from '../../shared/themes/theme';
import { checkThemeValue } from './validate';

export { BASE_THEMES };

/** PartyCast's own themes first, then the rest by name. */
const FIRST = ['partycast-classic', 'partycast-dark', 'partycast-light', 'high-contrast'];
const rank = (path: string) => {
  const index = FIRST.findIndex((id) => path.endsWith(`/${id}.json`));
  return index === -1 ? FIRST.length : index;
};

export const BUILT_IN_THEMES: readonly Theme[] = Object.entries(BUILT_IN_FILES)
  .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
  .map(([path, value]) => {
    const check = checkThemeValue(value, BASE_THEMES);
    if (!check.ok) {
      throw new Error(`Built-in theme ${path}: ${check.errors.join('; ')}`);
    }
    return check.theme;
  });
