// What may be a reaction (docs/spec/chat.md §2, `is_valid_emoji` in apps/server/src/text.rs):
// 1 to 16 characters (Unicode scalar values) with no whitespace or control characters,
// that show as an emoji (one has Emoji_Presentation, or U+FE0F follows one with the Emoji
// property), and at most 20 distinct emoji per message. The shared vectors in
// docs/spec/test-vectors/reactions-v1.json keep the two implementations equal, Unicode
// data included. The picker sends only one emoji, and asks a text-default one (©, ❤) to
// show as emoji; it shows whatever a server holds.

import type { Message } from '@partycast/protocol';

import { isControl, isWhitespace } from '../../../shared/characters';

export const MAX_EMOJI_LENGTH = 16;
export const MAX_REACTIONS = 20;

const PRESENTATION = /\p{Emoji_Presentation}/u;
const EMOJI = /^\p{Emoji}$/u;
const VARIATION_EMOJI = '\ufe0f';

/** The server's rule. */
export function isValidReaction(text: string): boolean {
  const characters = [...text];
  return (
    characters.length >= 1 &&
    characters.length <= MAX_EMOJI_LENGTH &&
    !characters.some((character) => isWhitespace(character) || isControl(character)) &&
    showsAsEmoji(characters)
  );
}

/** Some character shows as an emoji by default, or U+FE0F asks one to. */
function showsAsEmoji(characters: readonly string[]): boolean {
  return characters.some(
    (character, index) =>
      PRESENTATION.test(character) ||
      (character === VARIATION_EMOJI && EMOJI.test(characters[index - 1] ?? '')),
  );
}

/** A lone pictograph shown as text by default (©, ❤), asked to show as an emoji. */
const TEXT_DEFAULT = /^(?=\p{Extended_Pictographic})\P{Emoji_Presentation}$/u;

/** A pictograph, a regional-indicator flag or a keycap: the marks of an emoji sequence. */
const EMOJI_MARK = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * What the picker sends from free entry: exactly one emoji (one grapheme cluster with an
 * emoji mark in it), trimmed, with U+FE0F added to a lone text-default pictograph, that
 * the server's rule accepts too; otherwise `undefined`.
 */
export function singleEmoji(input: string): string | undefined {
  const trimmed = input.trim();
  const text = TEXT_DEFAULT.test(trimmed) ? `${trimmed}${VARIATION_EMOJI}` : trimmed;
  const clusters = [...graphemes.segment(text)];
  return clusters.length === 1 && EMOJI_MARK.test(text) && isValidReaction(text) ? text : undefined;
}

/** Whether adding `emoji` to `message` would pass the limit of distinct emoji. */
export function overLimit(message: Pick<Message, 'reactions'>, emoji: string): boolean {
  const shown = message.reactions.filter((reaction) => reaction.memberIds.length > 0);
  return shown.length >= MAX_REACTIONS && !shown.some((reaction) => reaction.emoji === emoji);
}
