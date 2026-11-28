#!/usr/bin/env node
// The version a release builds (RELEASING.md): one repository-wide version, read from
// apps/desktop/package.json. With a tag, fails unless the tag is exactly `v<version>`,
// and, given the latest published release's tag, unless the version is above it.
// Prints `version=`, `tag=` and `publish=` lines and appends them to $GITHUB_OUTPUT
// when set: `publish=true` only for a tag; without one (a manual dry run) nothing is
// published. The server's version joins this check with the server's release.
//
// Usage: node scripts/release-version.mjs [tag] [latest release tag]

import { appendFileSync, readFileSync } from 'node:fs';

const tag = process.argv[2] ?? '';
const latest = process.argv[3] ?? '';
const { version } = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'));

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`apps/desktop/package.json has version "${version}", not MAJOR.MINOR.PATCH`);
  process.exit(1);
}
if (tag !== '' && tag !== `v${version}`) {
  console.error(`Tag ${tag} does not match apps/desktop/package.json, which says ${version}.`);
  console.error('Bump the version first, then tag the commit that has it (RELEASING.md).');
  process.exit(1);
}

/** `a` compared with `b`, each `MAJOR.MINOR.PATCH`: negative, zero or positive. */
function compare(a, b) {
  const [x, y] = [a, b].map((value) => value.split('.').map(Number));
  return x.map((part, i) => part - y[i]).find((difference) => difference !== 0) ?? 0;
}

if (tag !== '' && latest !== '') {
  const published = latest.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(published) || compare(version, published) <= 0) {
    console.error(`Version ${version} is not above the latest release, ${latest}.`);
    process.exit(1);
  }
}

const lines = `version=${version}\ntag=v${version}\npublish=${tag !== ''}\n`;
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, lines);
}
process.stdout.write(lines);
