#!/usr/bin/env node
// Fails when Cargo.lock adds a crates.io release published less than three
// days ago, the release-age window in AGENTS.md. pnpm enforces the same window
// for npm through `minimumReleaseAge`; Cargo has no such setting.
//
// Usage: node scripts/check-crate-age.mjs [base-ref]   (default: origin/main)
// Only releases added since the merge base with `base-ref` are checked.
// CARGO_LOCK names another lock file, from the repository root: the client's
// workspace has its own (apps/client/Cargo.lock, ADR 0039).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MIN_AGE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = 'partycast-ci (https://github.com/frimbus-lab/partycast)';
const LOCK = process.env.CARGO_LOCK ?? 'Cargo.lock';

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

/**
 * The lockfile at the merge base, or at HEAD when the base ref is unavailable. A lock
 * file the merge base does not have yet is new, so every release in it is checked.
 */
function baseLock(ref) {
  let base;
  try {
    base = git('merge-base', 'HEAD', ref).trim();
  } catch {
    console.warn(`${ref} is unavailable; checking changes since HEAD only.`);
    base = 'HEAD';
  }
  try {
    return git('show', `${base}:${LOCK}`);
  } catch {
    console.warn(`${LOCK} is not in ${base}; checking every release in it.`);
    return '';
  }
}

/** The crate's file in the sparse index, which lists every release with its `pubtime`. */
function indexUrl(name) {
  const lower = name.toLowerCase();
  const directory =
    lower.length <= 2
      ? `${lower.length}`
      : lower.length === 3
        ? `3/${lower[0]}`
        : `${lower.slice(0, 2)}/${lower.slice(2, 4)}`;
  return `https://index.crates.io/${directory}/${lower}`;
}

async function fetched(url) {
  const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return response;
}

/**
 * When a release was published: from the sparse index, which a new lock file's
 * hundreds of crates can be read from without meeting the API's rate limit, or
 * from the API for a release whose index entry has no `pubtime`.
 */
async function publishedAt(name, version) {
  const lines = (await (await fetched(indexUrl(name))).text()).split('\n').filter(Boolean);
  const entry = lines.map((line) => JSON.parse(line)).find((row) => row.vers === version);
  if (entry?.pubtime) {
    return new Date(entry.pubtime);
  }
  const url = `https://crates.io/api/v1/crates/${name}/${version}`;
  return new Date((await (await fetched(url)).json()).version.created_at);
}

const before = registryPackages(baseLock(process.argv[2] ?? 'origin/main'));
const added = [...registryPackages(readFileSync(LOCK, 'utf8'))].filter(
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
  console.error(`Crates in ${LOCK} newer than ${MIN_AGE_DAYS} days; pin older versions:`);
  for (const line of tooNew) {
    console.error(`  ${line}`);
  }
  process.exit(1);
}
console.log(`Checked ${added.length} crate release(s) added to ${LOCK}; all are old enough.`);
