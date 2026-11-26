#!/usr/bin/env node
// Writes the Unicode emoji properties the reaction rule needs (docs/spec/chat.md §2) from
// this Node.js's Unicode data: the Rust tables in apps/server/src/text/emoji_tables.rs,
// and the same ranges in docs/spec/test-vectors/reactions-v1.json, which both reference
// implementations test against. Run it after a Unicode update, then
// `pnpm exec biome format --write docs/spec/test-vectors`, and review the diff.

import { readFileSync, writeFileSync } from 'node:fs';

/** Inclusive ranges of the code points `pattern` matches. */
function ranges(pattern) {
  const found = [];
  for (let point = 0; point <= 0x10ffff; point += 1) {
    if (point >= 0xd800 && point <= 0xdfff) {
      continue;
    }
    if (pattern.test(String.fromCodePoint(point))) {
      const last = found.at(-1);
      if (last && last[1] === point - 1) {
        last[1] = point;
      } else {
        found.push([point, point]);
      }
    }
  }
  return found;
}

const tables = {
  emojiPresentation: ranges(/^\p{Emoji_Presentation}$/u),
  emoji: ranges(/^\p{Emoji}$/u),
};

const hex = (point) => `0x${point.toString(16).toUpperCase().padStart(4, '0')}`;
const rust = (name, list) =>
  `pub const ${name}: &[(u32, u32)] = &[\n${list.map(([a, b]) => `    (${hex(a)}, ${hex(b)}),`).join('\n')}\n];\n`;

writeFileSync(
  'apps/server/src/text/emoji_tables.rs',
  `//! Unicode ${process.versions.unicode} emoji properties, written by \`node scripts/emoji-tables.mjs\`.\n` +
    '//! Inclusive, sorted code point ranges.\n\n' +
    '/// Characters with the `Emoji_Presentation` property: shown as emoji by default.\n' +
    rust('EMOJI_PRESENTATION', tables.emojiPresentation) +
    '\n/// Characters with the `Emoji` property; without `Emoji_Presentation`, they need\n' +
    '/// U+FE0F to show as emoji.\n' +
    rust('EMOJI', tables.emoji),
);

const vectorsFile = 'docs/spec/test-vectors/reactions-v1.json';
const vectors = JSON.parse(readFileSync(vectorsFile, 'utf8'));
vectors.unicode = process.versions.unicode;
vectors.emojiPresentation = tables.emojiPresentation;
vectors.emoji = tables.emoji;
writeFileSync(vectorsFile, `${JSON.stringify(vectors, null, 2)}\n`);
