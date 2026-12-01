#!/usr/bin/env node
// The desktop release files one platform's job must upload (release-desktop.yml): fails,
// naming each one, if any is missing from apps/desktop/dist, because upload-artifact's
// `if-no-files-found` only notices when every path is missing. Prints the paths, one per
// line, and writes them to $GITHUB_OUTPUT as `files` for the upload step.
//
// Usage: node scripts/release-files.mjs <windows|linux|macos> <version>

import { appendFileSync, existsSync } from 'node:fs';

const [os, version] = process.argv.slice(2);
const dist = 'apps/desktop/dist';
const name = `PartyCast-${version}`;

/** Required files, then blockmaps that are uploaded when electron-builder made them. */
const FILES = {
  // One installer per architecture; latest.yml lists both, and each copy takes its own.
  windows: [
    [`${name}-win-x64.exe`, `${name}-win-arm64.exe`, 'latest.yml'],
    [`${name}-win-x64.exe.blockmap`, `${name}-win-arm64.exe.blockmap`],
  ],
  // The AppImage keeps one name across versions, so an update replaces it in place; the
  // deb, rpm and pacman packages are versioned, as package managers expect. The notices
  // are the same for every platform, so one job uploads them.
  linux: [
    [
      'PartyCast-x86_64.AppImage',
      `${name}-linux-amd64.deb`,
      `${name}-linux-x86_64.rpm`,
      `${name}-linux-x86_64.pkg.tar.zst`,
      'latest-linux.yml',
      `${name}-third-party-notices.txt`,
    ],
    [],
  ],
  macos: [
    [
      `${name}-mac-arm64.dmg`,
      `${name}-mac-x64.dmg`,
      `${name}-mac-arm64.zip`,
      `${name}-mac-x64.zip`,
      'latest-mac.yml',
    ],
    ['arm64.dmg', 'x64.dmg', 'arm64.zip', 'x64.zip'].map((end) => `${name}-mac-${end}.blockmap`),
  ],
};

const lists = FILES[os];
if (!lists || !/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('usage: node scripts/release-files.mjs <windows|linux|macos> <version>');
  process.exit(2);
}
const [required, optional] = lists;
const missing = required.filter((file) => !existsSync(`${dist}/${file}`));
if (missing.length > 0) {
  console.error(`Missing from ${dist}: ${missing.join(', ')}`);
  process.exit(1);
}
const files = [...required, ...optional.filter((file) => existsSync(`${dist}/${file}`))].map(
  (file) => `${dist}/${file}`,
);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `files<<EOF\n${files.join('\n')}\nEOF\n`);
}
process.stdout.write(`${files.join('\n')}\n`);
