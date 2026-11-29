// What theme authors read: the JSON Schema of a theme file (docs/theme.schema.json) and
// the token reference in docs/themes.md, both generated from the schema and the token
// table, and checked against the committed files by reference.test.ts.

import { z } from 'zod';

import { AA_RULES, type RolePath } from '../../shared/themes/contrast';
import { colorRoles } from '../../shared/themes/tokens';
import { themeDocumentSchema } from './schema';

/** The theme file's JSON Schema, as committed in docs/theme.schema.json. */
export function themeJsonSchema(): string {
  const schema = z.toJSONSchema(themeDocumentSchema, { io: 'input', target: 'draft-2020-12' });
  return `${JSON.stringify(schema, null, 2)}\n`;
}

/** The ratio a role must reach, and against what, from the AA rules. */
function contrastNote(path: RolePath): string {
  const rules = AA_RULES.filter((rule) => rule.foreground === path);
  const ratios = [...new Set(rules.map((rule) => rule.ratio))];
  return ratios.map((ratio) => `${ratio}:1`).join(', ') || '—';
}

/** The Markdown table of every colour role, as docs/themes.md has it between its markers. */
export function tokenReference(): string {
  const rows = colorRoles().map(([group, role, token]) => {
    const path = `${group}.${role}` as RolePath;
    const fallback = token.inherits ? ` Left out, it is \`${token.inherits}\`.` : '';
    return `| \`${path}\` | \`--color-${token.css}\` | ${contrastNote(path)} | ${token.description}${fallback} |`;
  });
  return [
    '| Role | CSS property | Contrast it must meet | What it colours |',
    '| --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}
