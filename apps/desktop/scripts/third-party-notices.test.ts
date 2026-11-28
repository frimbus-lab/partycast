import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type BundledPackage,
  formatNotices,
  packageDirectory,
  readPackage,
  withDependencies,
} from './third-party-notices';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partycast-notices-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Writes a package into `<dir>/<parent>/node_modules/<name>` with these files. */
async function installPackage(
  parent: string,
  manifest: { name: string; license?: string; dependencies?: Record<string, string> },
  files: Record<string, string> = { LICENSE: `${manifest.name} license` },
) {
  const directory = join(dir, parent, 'node_modules', manifest.name);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({ version: '1.0.0', ...manifest }),
  );
  for (const [file, text] of Object.entries(files)) {
    await writeFile(join(directory, file), text);
  }
  return directory;
}

const pkg = (name: string, texts: BundledPackage['texts'] = []): BundledPackage => ({
  name,
  version: '1.0.0',
  license: 'MIT',
  texts,
});

describe('packageDirectory', () => {
  it('finds the innermost package of a module, scoped or not', () => {
    const store = '/repo/node_modules/.pnpm/a@1.0.0/node_modules';
    expect(packageDirectory(`${store}/react/cjs/react.production.js`)).toBe(`${store}/react`);
    expect(packageDirectory(`${store}/@livekit/protocol/dist/index.mjs?commonjs-es-import`)).toBe(
      `${store}/@livekit/protocol`,
    );
    expect(packageDirectory('\0C:\\repo\\node_modules\\zod\\index.js')).toBe(
      'C:/repo/node_modules/zod',
    );
  });

  it('ignores the app and workspace packages', () => {
    expect(packageDirectory('/repo/apps/desktop/src/main/index.ts')).toBeUndefined();
    expect(packageDirectory('/repo/packages/identity/src/index.ts')).toBeUndefined();
  });
});

describe('withDependencies', () => {
  it('adds production dependencies transitively, once each, without type packages', async () => {
    const top = await installPackage('', {
      name: 'top',
      dependencies: { inlined: '1', '@types/inlined': '1' },
    });
    await installPackage('', { name: 'inlined', dependencies: { top: '1', nested: '1' } });
    const nested = await installPackage('node_modules/inlined', { name: 'nested' });
    const names = withDependencies([top, top]).map((directory) => readPackage(directory, dir).name);
    expect(names).toEqual(['top', 'inlined', 'nested']);
    expect(withDependencies([nested])).toHaveLength(1);
  });

  it('fails on a dependency that is not installed', async () => {
    const top = await installPackage('', { name: 'top', dependencies: { missing: '1' } });
    expect(() => withDependencies([top])).toThrow('missing, a dependency of');
  });
});

describe('readPackage', () => {
  it('reads every license, copying and notice file, in name order', async () => {
    const directory = await installPackage(
      '',
      { name: 'many', license: 'Apache-2.0' },
      { 'NOTICE.md': 'notice', 'LICENSE-MIT': 'mit', COPYING: 'copying', 'README.md': 'no' },
    );
    expect(readPackage(directory, dir)).toEqual({
      name: 'many',
      version: '1.0.0',
      license: 'Apache-2.0',
      texts: [
        ['COPYING', 'copying'],
        ['LICENSE-MIT', 'mit'],
        ['NOTICE.md', 'notice'],
      ],
    });
  });

  it('takes the supplied texts of a package that ships none, and fails without them', async () => {
    const bare = await installPackage('', { name: '@scope/bare' }, {});
    expect(() => readPackage(bare, join(dir, 'supplied'))).toThrow(
      '@scope/bare@1.0.0 is bundled but has no license file',
    );
    await mkdir(join(dir, 'supplied', '@scope', 'bare'), { recursive: true });
    await writeFile(join(dir, 'supplied', '@scope', 'bare', 'LICENSE'), 'supplied');
    expect(readPackage(bare, join(dir, 'supplied')).texts).toEqual([['LICENSE', 'supplied']]);
  });
});

describe('formatNotices', () => {
  it('lists the packages in order, then each one with its cleaned texts', () => {
    const text = formatNotices([
      pkg('zod', [['LICENSE', '\r\n  Indented line \r\nlast\t\r\n\r\n']]),
      pkg('@bufbuild/protobuf'),
    ]);
    expect(text).toContain('- @bufbuild/protobuf 1.0.0, MIT\n- zod 1.0.0, MIT\n');
    expect(text.indexOf('\n@bufbuild/protobuf 1.0.0, MIT\n')).toBeLessThan(
      text.indexOf('\nzod 1.0.0, MIT\n'),
    );
    expect(text).toMatch(/\nzod 1\.0\.0, MIT\n\nLICENSE:\n\n {2}Indented line\nlast\n$/);
  });
});
