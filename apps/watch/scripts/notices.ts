// The watch page's third-party notices: the license texts of every npm package its bundle
// carries (livekit-client and what it brings, and the Figtree font), written to dist/third-party-notices.txt,
// which the page links to and the server serves with it. The bundle strips license
// comments, so the texts ship beside it.
//
// Which packages count, and where their texts come from, is the desktop app's rule
// (apps/desktop/scripts/third-party-notices.ts), reused here: a package counts when the
// bundle renders any of its modules, with its production dependencies (and here also when
// the bundle carries a stylesheet or font of it); a package without
// license files fails the build unless apps/desktop/licenses/<package> supplies them.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { Plugin } from 'vite';

import {
  type BundledPackage,
  packageDirectory,
  readPackage,
  withDependencies,
} from '../../desktop/scripts/third-party-notices.ts';

const title = (pkg: BundledPackage) => `${pkg.name} ${pkg.version}, ${pkg.license}`;

/** LF line endings and no trailing whitespace, whatever the package shipped. */
const clean = (text: string) =>
  text
    .replace(/[ \t\r]+$/gm, '')
    .replace(/^\n+/, '')
    .trimEnd();

/** The notices file for these packages, in name and version order. */
export function formatNotices(packages: readonly BundledPackage[]): string {
  const sorted = [...packages].sort(
    (a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'),
  );
  const header = [
    'Third-party software in the PartyCast watch page',
    '================================================',
    '',
    'PartyCast is licensed under the Apache License, Version 2.0.',
    'The watch page bundles the npm packages below, each under the license texts',
    'that follow.',
    '',
    ...sorted.map((pkg) => `- ${title(pkg)}`),
  ];
  const sections = sorted.map((pkg) =>
    [
      '-'.repeat(80),
      title(pkg),
      ...pkg.texts.flatMap(([file, text]) => ['', `${file}:`, '', clean(text)]),
    ].join('\n'),
  );
  return `${[header.join('\n'), ...sections].join('\n\n')}\n`;
}

/** Stylesheets and fonts, which the bundle carries whole rather than as rendered modules. */
const CARRIED_WHOLE = /\.(css|woff2?)(\?|$)/;

/** The npm packages whose modules `bundle` renders, and those of the stylesheets in `ids`. */
function bundledDirectories(
  bundle: Record<string, { type: string }>,
  ids: Iterable<string>,
): Set<string> {
  const directories = new Set<string>();
  for (const id of ids) {
    const directory = CARRIED_WHOLE.test(id) ? packageDirectory(id) : undefined;
    if (directory) {
      directories.add(directory);
    }
  }
  for (const chunk of Object.values(bundle)) {
    const modules =
      'modules' in chunk ? (chunk.modules as Record<string, { renderedLength: number }>) : {};
    for (const [id, module] of Object.entries(modules)) {
      const directory = module.renderedLength > 0 ? packageDirectory(id) : undefined;
      if (directory) {
        directories.add(directory);
      }
    }
  }
  return directories;
}

/**
 * Writes the notices of the packages the build bundles to `output`, with the license texts
 * in `supplied` for packages that ship none; a bundled package with none fails the build.
 */
export function thirdPartyNotices(output: string, supplied: string): Plugin {
  let directories = new Set<string>();
  return {
    name: 'partycast:watch-notices',
    apply: 'build',
    generateBundle(_options, bundle) {
      directories = bundledDirectories(bundle, this.getModuleIds());
    },
    closeBundle() {
      const packages = withDependencies(directories).map((directory) =>
        readPackage(directory, supplied),
      );
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(output, formatNotices(packages));
    },
  };
}
