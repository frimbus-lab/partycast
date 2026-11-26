// Character classes of the message formatting (docs/spec/chat.md §6), shared by the
// renderer's parser and the main process, which re-checks links before opening them.
// They match Rust's `char::is_whitespace` and `char::is_alphanumeric`, which the
// reference parser uses; JavaScript's `\s` and `\w` differ from both.

/** Unicode `White_Space`, as listed in docs/spec/test-vectors/names-v1.json. */
const WHITE_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
  0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

/** `Alphabetic`, or a general category of `N`: Rust's `char::is_alphanumeric`. */
const ALPHANUMERIC = /^[\p{Alphabetic}\p{N}]$/u;

/** ``!"#$%&'()*+,-./:;<=>?@[\]^_`{|}~``. */
const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;

export function isWhitespace(character: string | undefined): boolean {
  return character !== undefined && WHITE_SPACE.has(character.codePointAt(0) ?? -1);
}

/** Category Cc, Rust's `char::is_control`: U+0000–U+001F and U+007F–U+009F. */
export function isControl(character: string): boolean {
  const point = character.codePointAt(0) ?? 0;
  return point <= 0x1f || (point >= 0x7f && point <= 0x9f);
}

export function isAlphanumeric(character: string | undefined): boolean {
  return character !== undefined && ALPHANUMERIC.test(character);
}

export function isAsciiPunctuation(character: string | undefined): boolean {
  return character !== undefined && ASCII_PUNCTUATION.test(character);
}

/**
 * Characters that reorder text around them, which could make a link look like another:
 * the Arabic letter mark, the directional marks, and the embedding, override and isolate
 * controls.
 */
export function isBidiControl(character: string): boolean {
  const point = character.codePointAt(0) ?? -1;
  return (
    point === 0x61c ||
    point === 0x200e ||
    point === 0x200f ||
    (point >= 0x202a && point <= 0x202e) ||
    (point >= 0x2066 && point <= 0x2069)
  );
}

/** The character (code point) that ends just before index `at` of `text`, if any. */
export function characterBefore(text: string, at: number): string | undefined {
  if (at <= 0) {
    return undefined;
  }
  const low = text.charCodeAt(at - 1);
  const high = at >= 2 ? text.charCodeAt(at - 2) : 0;
  const pair = low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
  return pair ? text.slice(at - 2, at) : text.slice(at - 1, at);
}

/** The character (code point) that starts at index `at` of `text`, if any. */
export function characterAt(text: string, at: number): string | undefined {
  const point = text.codePointAt(at);
  return point === undefined ? undefined : String.fromCodePoint(point);
}
