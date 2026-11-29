import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkThemeFile, writeThemeSchema } from './cli';
import { themeJsonSchema } from './reference';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-theme-cli-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const write = async (value: object) => {
  const file = join(dir, 'theme.json');
  await writeFile(
    file,
    JSON.stringify({ format: 1, id: 'mine', name: 'Mine', scheme: 'dark', ...value }),
  );
  return file;
};

describe('mise run theme:check', () => {
  it('passes a valid theme that meets AA, naming the roles it inherits', async () => {
    const report = await checkThemeFile(await write({ colors: { text: { normal: '#ffffff' } } }));
    expect(report.code).toBe(0);
    expect(report.lines.join('\n')).toMatch(
      /Mine \(dark\) is a valid theme[\s\S]*roles come from partycast-dark[\s\S]*meets WCAG AA/,
    );
  });

  it('names the roles that follow others of the same theme', async () => {
    const report = await checkThemeFile(await write({}));
    expect(report.lines.join('\n')).toMatch(/status\.warning \(as status\.danger\)/);
  });

  it('fails on contrast, listing each pair', async () => {
    const report = await checkThemeFile(await write({ colors: { text: { muted: '#333333' } } }));
    expect(report.code).toBe(1);
    expect(report.lines.join('\n')).toMatch(
      /text\.muted on background\.app: [\d.]+:1, needs 4\.5:1/,
    );
  });

  it('fails on an invalid theme, listing each error', async () => {
    const report = await checkThemeFile(await write({ scheme: 'sepia' }));
    expect(report).toMatchObject({ code: 1 });
    expect(report.lines[1]).toMatch(/^ {2}scheme:/);
  });
});

describe('mise run theme:schema', () => {
  it('writes the JSON Schema from the code', async () => {
    const file = join(dir, 'schema.json');
    expect((await writeThemeSchema(file)).code).toBe(0);
    expect(await readFile(file, 'utf8')).toBe(themeJsonSchema());
  });
});
