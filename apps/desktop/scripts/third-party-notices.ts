// The desktop app's third-party notices: every npm package whose code the production
// build bundles, with its license texts. The bundles strip license comments, so the
// texts ship beside them, in resources/licenses (electron-builder.yml).
//
// A package counts when a bundle renders any of its modules, and so do its production
// dependencies, transitively, since some packages (livekit-client) arrive with theirs
// already inlined. Workspace packages are PartyCast's own, under LICENSE; Electron
// ships its own license files. A bundled package without license files fails the
// build unless apps/desktop/licenses/<package> supplies them: those of its source
// repository, or else its declared license with its author (lazy-val). Remove them
// once the package ships its own.
//
// One `thirdPartyNotices` collects from every build of the app (main, preload, the
// renderer and its worker): electron-vite runs them in one process with one config,
// and each build rewrites the file with what all of them bundled so far.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import type { Plugin } from 'vite';

export interface BundledPackage {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  /** Each license, copying or notice file of the package, by file name. */
  readonly texts: readonly (readonly [file: string, text: string])[];
}

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly license?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-]|$)/i;

/** The directory of the node_modules package a bundled module id belongs to, if any. */
export function packageDirectory(id: string): string | undefined {
  const path = id.replace(/^\0/, '').replace(/\?.*$/, '').replaceAll('\\', '/');
  const at = path.lastIndexOf('/node_modules/');
  if (at < 0) {
    return undefined;
  }
  const start = at + '/node_modules/'.length;
  const segments = path.slice(start).split('/');
  const name = segments[0]?.startsWith('@') ? segments.slice(0, 2) : segments.slice(0, 1);
  return path.slice(0, start) + name.join('/');
}

const readManifest = (directory: string) =>
  JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest;

/** Where Node.js would find `dependency` from the package in `directory`. */
function dependencyDirectory(directory: string, dependency: string): string {
  for (let at = directory; at !== dirname(at); at = dirname(at)) {
    const candidate = join(at, 'node_modules', dependency);
    if (existsSync(join(candidate, 'package.json'))) {
      return candidate;
    }
  }
  throw new Error(`${dependency}, a dependency of ${directory}, is not installed`);
}

/** These package directories and their production dependencies, transitively. */
export function withDependencies(directories: Iterable<string>): string[] {
  const found = new Set<string>();
  const visit = (directory: string) => {
    const real = realpathSync(directory);
    if (found.has(real)) {
      return;
    }
    found.add(real);
    const dependencies = Object.keys(readManifest(real).dependencies ?? {});
    for (const dependency of dependencies.filter((name) => !name.startsWith('@types/'))) {
      visit(dependencyDirectory(real, dependency));
    }
  };
  for (const directory of directories) {
    visit(directory);
  }
  return [...found];
}

const licenseFiles = (directory: string) =>
  existsSync(directory)
    ? readdirSync(directory)
        .filter((file) => LICENSE_FILE.test(file))
        .sort()
        .map((file) => [file, readFileSync(join(directory, file), 'utf8')] as const)
    : [];

/** A package's license files, or those `supplied` holds for it when it ships none. */
function licenseTexts(directory: string, manifest: Manifest, supplied: string) {
  const texts = licenseFiles(directory);
  const found = texts.length > 0 ? texts : licenseFiles(join(supplied, manifest.name));
  if (found.length === 0) {
    throw new Error(
      `${manifest.name}@${manifest.version} is bundled but has no license file; add its texts to ${supplied}`,
    );
  }
  return found;
}

/** Reads a package's name, version, license and license texts from its directory. */
export function readPackage(directory: string, supplied: string): BundledPackage {
  const manifest = readManifest(directory);
  return {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license ?? 'see its license text',
    texts: licenseTexts(directory, manifest, supplied),
  };
}

/** LF line endings and no trailing whitespace, whatever the package shipped. */
const clean = (text: string) =>
  text
    .replace(/[ \t\r]+$/gm, '')
    .replace(/^\n+/, '')
    .trimEnd();

const title = (pkg: BundledPackage) => `${pkg.name} ${pkg.version}, ${pkg.license}`;

/** The notices file for these packages, in name and version order. */
export function formatNotices(packages: readonly BundledPackage[]): string {
  const sorted = [...packages].sort(
    (a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'),
  );
  const header = [
    'Third-party software in PartyCast',
    '=================================',
    '',
    'PartyCast is licensed under the Apache License, Version 2.0 (LICENSE.txt).',
    'The app bundles the npm packages below, each under the license texts that',
    'follow. Electron and Chromium ship their own license files with the app.',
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

/**
 * Collects bundled packages across builds and writes their notices to `output`, with
 * the license texts in `supplied` for packages that ship none.
 */
export function thirdPartyNotices(output: string, supplied: string): () => Plugin {
  const directories = new Set<string>();
  return () => ({
    name: 'partycast:third-party-notices',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        const modules = chunk.type === 'chunk' ? Object.entries(chunk.modules) : [];
        for (const [id, module] of modules) {
          const directory = module.renderedLength > 0 ? packageDirectory(id) : undefined;
          if (directory) {
            directories.add(directory);
          }
        }
      }
    },
    closeBundle() {
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(
        output,
        formatNotices(
          withDependencies(directories).map((directory) => readPackage(directory, supplied)),
        ),
      );
    },
  });
}
