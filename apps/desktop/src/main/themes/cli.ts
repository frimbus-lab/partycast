// `mise run theme:check <file>` and `mise run theme:schema`: the same checks the app makes
// when it imports a theme, for theme authors and AI agents, run by scripts/theme.mjs.

import { readFile, writeFile } from 'node:fs/promises';

import { BASE_THEMES } from './builtins';
import { themeJsonSchema } from './reference';
import { checkTheme } from './validate';

export interface Report {
  readonly code: number;
  readonly lines: readonly string[];
}

/** Checks a theme file: 0 when it is valid and meets WCAG AA, 1 otherwise. */
export async function checkThemeFile(path: string): Promise<Report> {
  const check = checkTheme(await readFile(path, 'utf8'), BASE_THEMES);
  if (!check.ok) {
    return {
      code: 1,
      lines: [`${path} is not a valid theme:`, ...check.errors.map((error) => `  ${error}`)],
    };
  }
  const { theme, inherited, contrast } = check;
  const lines = [`${path}: ${theme.name} (${theme.scheme}) is a valid theme.`];
  if (inherited.length > 0) {
    lines.push(
      `  ${inherited.length} roles come from partycast-${theme.scheme}: ${inherited.join(', ')}`,
    );
  }
  if (contrast.length === 0) {
    return { code: 0, lines: [...lines, '  Every contrast rule meets WCAG AA.'] };
  }
  return {
    code: 1,
    lines: [
      ...lines,
      `  ${contrast.length} contrast rules miss WCAG AA (the app imports it, with warnings):`,
      ...contrast.map(
        (problem) =>
          `  ${problem.foreground} on ${problem.background}: ${problem.actual}:1, needs ${problem.ratio}:1`,
      ),
    ],
  };
}

/** Rewrites the committed JSON Schema from the schema in code. */
export async function writeThemeSchema(path: string): Promise<Report> {
  await writeFile(path, themeJsonSchema());
  return { code: 0, lines: [`Wrote ${path}`] };
}
