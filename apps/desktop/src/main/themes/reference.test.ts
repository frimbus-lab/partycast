// The docs theme authors read must not drift from the code: the token table in
// docs/themes.md, the JSON Schema in docs/theme.schema.json, and the full example, which
// must pass every check.

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { BASE_THEMES } from './builtins';
import { themeJsonSchema, tokenReference } from './reference';
import { checkTheme } from './validate';

const docs = `${import.meta.dirname}/../../../../../docs`;
/** A committed text file, with Windows checkouts' CRLF line ends read as LF. */
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const guide = read(`${docs}/themes.md`);

/** Table rows as their cells, so Biome's column alignment does not matter. */
const cells = (table: string) =>
  table
    .trim()
    .split('\n')
    .filter((line) => !/^\|[\s|-]+\|$/.test(line))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );

const between = (text: string, start: string, end: string) => {
  const from = text.indexOf(start) + start.length;
  return text.slice(from, text.indexOf(end, from));
};

describe('docs/themes.md', () => {
  it('lists every colour role, as the token table defines it', () => {
    const table = between(guide, '<!-- tokens:start -->', '<!-- tokens:end -->');
    expect(cells(table)).toEqual(cells(tokenReference()));
  });

  it('has a full example that passes every check', () => {
    const example = between(between(guide, '## A full example', '## Tweaks'), '```json', '```');
    const check = checkTheme(example, BASE_THEMES);
    expect(check.ok && check.contrast).toEqual([]);
    expect(check.ok && check.inherited).toEqual([]);
  });
});

describe('docs/theme.schema.json', () => {
  it('is the schema in code; `mise run theme:schema` rewrites it', () => {
    expect(read(`${docs}/theme.schema.json`)).toBe(themeJsonSchema());
  });
});
