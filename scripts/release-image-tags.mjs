#!/usr/bin/env node
// The tags the server image of a release gets once the release is published
// (docs/adr/0015-server-updates.md): always X.Y.Z; X.Y unless a newer X.Y.*
// release is published; latest unless any newer release is. A patch to an
// older line therefore moves neither X.Y nor latest backwards. Reads the
// published releases' tags (vX.Y.Z) from standard input, one per line, and
// prints one image reference per line.
//
// Usage: gh release list --json tagName --jq '.[].tagName' |
//          node scripts/release-image-tags.mjs <version> <image>

import { readFileSync } from 'node:fs';

/** `[major, minor, patch]` of `MAJOR.MINOR.PATCH` or `vMAJOR.MINOR.PATCH`, or undefined. */
function parse(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  return match ? match.slice(1).map(Number) : undefined;
}

/** Whether version `a` is newer than version `b`. */
function newer(a, b) {
  const index = a.findIndex((part, i) => part !== b[i]);
  return index !== -1 && a[index] > b[index];
}

const [version = '', image = ''] = process.argv.slice(2);
const own = parse(version);
if (!own || image === '') {
  console.error('Usage: node scripts/release-image-tags.mjs <MAJOR.MINOR.PATCH> <image>');
  process.exit(1);
}
const published = readFileSync(0, 'utf8').split('\n').map(parse).filter(Boolean);
const line = own.slice(0, 2).join('.');
const tags = [own.join('.')];
if (!published.some((other) => other.slice(0, 2).join('.') === line && newer(other, own))) {
  tags.push(line);
}
if (!published.some((other) => newer(other, own))) {
  tags.push('latest');
}
process.stdout.write(tags.map((tag) => `${image}:${tag}\n`).join(''));
