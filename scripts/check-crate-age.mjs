#!/usr/bin/env node
// Fails when Cargo.lock adds a crates.io release published less than three
// days ago, the release-age window in AGENTS.md. pnpm enforces the same window
// for npm through `minimumReleaseAge`; Cargo has no such setting.
//
// Usage: node scripts/check-crate-age.mjs [base-ref]   (default: origin/main)
// Only releases added since the merge base with `base-ref` are checked.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MIN_AGE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = 'partycast-ci (https://github.com/frimbus-lab/partycast)';

/** `name@version` of every crates.io package in a Cargo.lock. */
function registryPackages(lock) {
  const found = new Set();
  for (const block of lock.split('[[package]]')) {
    const name = /^name = "(.+)"$/m.exec(block)?.[1];
    const version = /^version = "(.+)"$/m.exec(block)?.[1];
    if (name && version && /^source = "registry\+/m.test(block)) {
      found.add(`${name}@${version}`);
    }
  }
  return found;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

/** The lockfile at the merge base, or at HEAD when the base ref is unavailable. */
function baseLock(ref) {
  try {
    return git('show', `${git('merge-base', 'HEAD', ref).trim()}:Cargo.lock`);
  } catch {
    console.warn(`${ref} is unavailable; checking changes since HEAD only.`);
    return git('show', 'HEAD:Cargo.lock');
  }
}

async function publishedAt(name, version) {
  const url = `https://crates.io/api/v1/crates/${name}/${version}`;
  const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!response.ok) {
    throw new Error(`crates.io answered ${response.status} for ${name} ${version}`);
  }
  const body = await response.json();
  return new Date(body.version.created_at);
}

const before = registryPackages(baseLock(process.argv[2] ?? 'origin/main'));
const added = [...registryPackages(readFileSync('Cargo.lock', 'utf8'))].filter(
  (entry) => !before.has(entry),
);
const tooNew = [];
for (const entry of added) {
  const [name, version] = entry.split('@');
  const published = await publishedAt(name, version);
  if (Date.now() - published.getTime() < MIN_AGE_DAYS * DAY_MS) {
    tooNew.push(`${name} ${version} (published ${published.toISOString()})`);
  }
}
if (tooNew.length > 0) {
  console.error(`Crates newer than ${MIN_AGE_DAYS} days; pin older versions:`);
  for (const line of tooNew) {
    console.error(`  ${line}`);
  }
  process.exit(1);
}
console.log(`Checked ${added.length} added crate release(s); all are old enough.`);
