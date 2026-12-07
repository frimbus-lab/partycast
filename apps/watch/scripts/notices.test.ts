import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { thirdPartyNotices } from './notices';

const made: string[] = [];

/** A node_modules tree with one package, with or without a license file. */
function project(license: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'watch-notices-'));
  made.push(root);
  const directory = join(root, 'node_modules', 'tone-maker');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({ name: 'tone-maker', version: '1.2.3', license: 'MIT' }),
  );
  if (license) {
    writeFileSync(join(directory, 'LICENSE'), 'MIT License\n\nCopyright the tone makers.  \r\n');
  }
  const font = join(root, 'node_modules', 'a-font', 'index.css');
  return { root, module: join(directory, 'index.js'), font, output: join(root, 'notices.txt') };
}

/** Runs the plugin over a bundle that renders `module` and carries no stylesheet. */
function build(paths: ReturnType<typeof project>, ids: string[] = []) {
  const plugin = thirdPartyNotices(paths.output, join(paths.root, 'supplied'));
  const bundle = {
    'index.js': { type: 'chunk', modules: { [paths.module]: { renderedLength: 10 } } },
    'unused.js': { type: 'chunk', modules: { '/src/main.ts': { renderedLength: 0 } } },
    'index.css': { type: 'asset' },
  };
  const context = { getModuleIds: () => ids[Symbol.iterator]() };
  (plugin.generateBundle as (this: unknown, o: unknown, b: unknown) => void).call(
    context,
    {},
    bundle,
  );
  (plugin.closeBundle as () => void)();
}

afterEach(() => {
  for (const root of made.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('the watch page’s third-party notices', () => {
  it('list each bundled package with its license text', () => {
    const paths = project(true);
    build(paths);
    const notices = readFileSync(paths.output, 'utf8');
    expect(notices).toContain('Third-party software in the PartyCast watch page');
    expect(notices).toContain('- tone-maker 1.2.3, MIT');
    expect(notices).toContain('LICENSE:\n\nMIT License\n\nCopyright the tone makers.\n');
  });

  it('fail the build when a bundled package has no license text', () => {
    const paths = project(false);
    expect(() => build(paths)).toThrow('tone-maker@1.2.3 is bundled but has no license file');
  });

  it('count the packages of the stylesheets and fonts the bundle carries', () => {
    const paths = project(true);
    mkdirSync(join(paths.root, 'node_modules', 'a-font'), { recursive: true });
    writeFileSync(
      join(paths.root, 'node_modules', 'a-font', 'package.json'),
      JSON.stringify({ name: 'a-font', version: '5.3.0', license: 'OFL-1.1' }),
    );
    writeFileSync(join(paths.root, 'node_modules', 'a-font', 'LICENSE'), 'SIL Open Font License');
    build(paths, [paths.font, '/src/styles.css']);
    expect(readFileSync(paths.output, 'utf8')).toContain('- a-font 5.3.0, OFL-1.1');
  });
});
