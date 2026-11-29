// `mise run theme:check <file>` and `mise run theme:schema`: the same checks the app makes
// when it imports a theme, for theme authors and AI agents, run by scripts/theme.mjs.

import { readFile, writeFile } from 'node:fs/promises';

import type { Theme } from '../../shared/themes/theme';
import { inheritedFrom } from '../../shared/themes/tokens';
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
  const { theme, contrast } = check;
  const lines = [`${path}: ${theme.name} (${theme.scheme}) is a valid theme.`, ...origins(check)];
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

/** Where the roles a theme left out come from: the base theme, or its own other roles. */
function origins({ theme, inherited }: { theme: Theme; inherited: readonly string[] }): string[] {
  const derived = inherited.filter((path) => inheritedFrom(path) !== undefined);
  const based = inherited.filter((path) => inheritedFrom(path) === undefined);
  const lines: string[] = [];
  if (based.length > 0) {
    lines.push(`  ${based.length} roles come from partycast-${theme.scheme}: ${based.join(', ')}`);
  }
  if (derived.length > 0) {
    const pairs = derived.map((path) => `${path} (as ${inheritedFrom(path)})`);
    lines.push(`  ${derived.length} roles follow others of this theme: ${pairs.join(', ')}`);
  }
  return lines;
}

/** Rewrites the committed JSON Schema from the schema in code. */
export async function writeThemeSchema(path: string): Promise<Report> {
  await writeFile(path, themeJsonSchema());
  return { code: 0, lines: [`Wrote ${path}`] };
}
