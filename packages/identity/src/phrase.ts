// The recovery phrase encoding (identity §14.1): BIP-39 entropy encoding of 128 bits with
// the English word list. Only the encoding is BIP-39; keys are derived with HKDF (§14.2).

import { createHash } from 'node:crypto';

import { ENGLISH } from './wordlist';

const ENTROPY_BYTES = 16;
const WORD_COUNT = 12;
const WORD_BITS = 11;
/** A prefix this long names one word: the English list's first four letters are unique. */
const PREFIX_LETTERS = 4;
/**
 * Unicode White_Space, which separates words; runs give empty tokens, which are dropped. Spelled out because JavaScript's `\s`
 * differs from it (it adds U+FEFF and lacks U+0085).
 */
const WHITE_SPACE = /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;

export type PhraseErrorReason = 'wrongCount' | 'unknownWord' | 'badChecksum';

/** Why typed words are not a recovery phrase, checked in the order of the reasons above. */
export class PhraseError extends Error {
  constructor(readonly reason: PhraseErrorReason) {
    super(`Not a recovery phrase: ${reason}`);
    this.name = 'PhraseError';
  }
}

/** The top four bits of `SHA-256(entropy)`. */
function checksum(entropy: Uint8Array): bigint {
  return BigInt(createHash('sha256').update(entropy).digest().readUInt8(0) >> 4);
}

/** The phrase for 16 bytes of entropy: 12 words of the English list, joined with spaces. */
export function encodePhrase(entropy: Uint8Array): string {
  if (entropy.length !== ENTROPY_BYTES) {
    throw new RangeError('Recovery entropy must be exactly 16 bytes');
  }
  // `entropy ‖ checksum`, 132 bits, read as twelve 11-bit big-endian indexes.
  const bits = (BigInt(`0x${Buffer.from(entropy).toString('hex')}`) << 4n) | checksum(entropy);
  const words = Array.from({ length: WORD_COUNT }, (_, word) => {
    const shift = BigInt(WORD_BITS * (WORD_COUNT - 1 - word));
    return ENGLISH[Number((bits >> shift) & 0x7ffn)];
  });
  return words.join(' ');
}

/** The index of the word `token` names: itself, or the one word it prefixes with 4+ letters. */
function findWord(token: string): number {
  const prefix = token.length >= PREFIX_LETTERS;
  return ENGLISH.findIndex((word) => word === token || (prefix && word.startsWith(token)));
}

/**
 * Whether one typed word names a word of the list under rule 3 of §14.1, after ASCII
 * lowercasing: itself, or the one word it prefixes with four letters or more. For showing
 * which word of twelve is unknown; `decodePhrase` decides whether the words are a phrase.
 */
export function isPhraseWord(typed: string): boolean {
  return findWord(asciiLowercase(typed)) >= 0;
}

/** `typed` with ASCII letters lowercased, and nothing else changed. */
function asciiLowercase(typed: string): string {
  return typed.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** The 11-bit word indexes of typed words, throwing `PhraseError` for a wrong count or word. */
function wordIndexes(typed: string): number[] {
  const tokens = asciiLowercase(typed)
    .split(WHITE_SPACE)
    .filter((token) => token !== '');
  if (tokens.length !== WORD_COUNT) {
    throw new PhraseError('wrongCount');
  }
  return tokens.map((token) => {
    const index = findWord(token);
    if (index < 0) {
      throw new PhraseError('unknownWord');
    }
    return index;
  });
}

/**
 * Decodes typed words into 16 bytes of entropy: ASCII letters are lowercased, words are
 * separated by runs of Unicode white space, and a word may be cut to a prefix of four or more
 * letters. Throws `PhraseError`. The caller erases the result once done.
 */
export function decodePhrase(typed: string): Uint8Array {
  const bits = wordIndexes(typed).reduce((all, index) => (all << 11n) | BigInt(index), 0n);
  const hex = (bits >> 4n).toString(16).padStart(ENTROPY_BYTES * 2, '0');
  const entropy = new Uint8Array(Buffer.from(hex, 'hex'));
  if ((bits & 0xfn) !== checksum(entropy)) {
    // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
    entropy.fill(0);
    throw new PhraseError('badChecksum');
  }
  return entropy;
}
