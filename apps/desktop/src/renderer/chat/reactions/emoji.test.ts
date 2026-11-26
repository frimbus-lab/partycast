// biome-ignore lint/correctness/noNodejsModules: a test reading the shared vectors; it never ships.
import { readFileSync } from 'node:fs';

import { fc, test } from '@fast-check/vitest';
import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { isValidReaction, MAX_EMOJI_LENGTH, MAX_REACTIONS, overLimit, singleEmoji } from './emoji';
import { PICKER_EMOJI } from './emoji-set';

interface Vectors {
  readonly maxLength: number;
  readonly maxDistinct: number;
  readonly emojiPresentation: readonly [number, number][];
  readonly emoji: readonly [number, number][];
  readonly cases: readonly { input: string; repeat?: number; valid: boolean }[];
}

const vectors: Vectors = JSON.parse(
  readFileSync(
    `${import.meta.dirname}/../../../../../../docs/spec/test-vectors/reactions-v1.json`,
    'utf8',
  ),
);

describe('reaction rules (chat.md §2)', () => {
  it('match the shared vectors', () => {
    expect(vectors.maxLength).toBe(MAX_EMOJI_LENGTH);
    expect(vectors.maxDistinct).toBe(MAX_REACTIONS);
    for (const { input, repeat, valid } of vectors.cases) {
      expect(
        isValidReaction(input.repeat(repeat ?? 1)),
        `${JSON.stringify(input)} × ${repeat}`,
      ).toBe(valid);
    }
  });

  it('use the same Unicode emoji properties as the server', () => {
    const inside = (ranges: readonly [number, number][], point: number) =>
      ranges.some(([first, last]) => point >= first && point <= last);
    const differ: string[] = [];
    for (let point = 0; point <= 0x10ffff; point += 1) {
      const character = point < 0xd800 || point > 0xdfff ? String.fromCodePoint(point) : '';
      const presentation = /\p{Emoji_Presentation}/u.test(character);
      const emoji = /\p{Emoji}/u.test(character);
      if (
        presentation !== inside(vectors.emojiPresentation, point) ||
        emoji !== inside(vectors.emoji, point)
      ) {
        differ.push(point.toString(16));
      }
    }
    expect(differ).toEqual([]);
    // Every code point: slow under coverage instrumentation.
  }, 60_000);

  it('accept every emoji the picker offers, as one emoji each', () => {
    for (const emoji of PICKER_EMOJI) {
      expect(singleEmoji(emoji)).toBe(emoji);
    }
    expect(new Set(PICKER_EMOJI).size).toBe(PICKER_EMOJI.length);
  });

  it('take exactly one emoji from free entry', () => {
    expect(singleEmoji(' 👨‍👩‍👧‍👦 ')).toBe('👨‍👩‍👧‍👦');
    expect(singleEmoji('🇧🇷')).toBe('🇧🇷');
    expect(singleEmoji('1️⃣')).toBe('1️⃣');
    for (const refused of ['', 'lol', '👍👍', '👍 x', 'a', '​']) {
      expect(singleEmoji(refused), refused).toBeUndefined();
    }
  });

  test.prop([fc.string({ unit: 'grapheme', maxLength: 4 })])(
    'never send what the server would refuse',
    (text) => {
      const emoji = singleEmoji(text);
      if (emoji !== undefined) {
        expect(isValidReaction(emoji)).toBe(true);
      }
    },
  );

  it('stop a new emoji past the limit, but not one already there', () => {
    const reactions = Array.from({ length: MAX_REACTIONS }, (_, n) => ({
      emoji: String.fromCodePoint(0x1f600 + n),
      memberIds: [2],
    }));
    const full = build('Message', { reactions });
    expect(overLimit(full, '🎮')).toBe(true);
    expect(overLimit(full, '😀')).toBe(false);
    const emptied = { reactions: [...reactions.slice(1), { emoji: '😀', memberIds: [] }] };
    expect(overLimit(emptied, '🎮')).toBe(false);
  });
});
