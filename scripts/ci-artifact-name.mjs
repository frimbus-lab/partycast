#!/usr/bin/env node
// Names a desktop package's CI artifact after the app version and commit:
// partycast-<os>-<version>[-<yyyymmdd>]-<short sha>. Prints `name=<artifact>`
// and appends it to $GITHUB_OUTPUT when set, so any runner shell can call it.
//
// Usage: node scripts/ci-artifact-name.mjs <os> [--dated]

import { appendFileSync, readFileSync } from 'node:fs';

const [os, flag] = process.argv.slice(2);
const sha = process.env.GITHUB_SHA ?? '';
if (!os || (flag !== undefined && flag !== '--dated') || sha.length < 7) {
  console.error('usage: GITHUB_SHA=<sha> node scripts/ci-artifact-name.mjs <os> [--dated]');
  process.exit(2);
}

const { version } = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'));
const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const parts = ['partycast', os, version, ...(flag ? [date] : []), sha.slice(0, 7)];
const line = `name=${parts.join('-')}\n`;

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, line);
}
process.stdout.write(line);
