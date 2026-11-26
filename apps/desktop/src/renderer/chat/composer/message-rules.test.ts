// biome-ignore lint/correctness/noNodejsModules: a test reading the shared vectors; it never ships.
import { readFileSync } from 'node:fs';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { checkMessage, MAX_MESSAGE_LENGTH } from './message-rules';

interface MessageVectors {
  readonly maxLength: number;
  readonly cases: readonly { input: string; repeat?: number; valid: boolean }[];
}

const vectors = JSON.parse(
  readFileSync(
    `${import.meta.dirname}/../../../../../../docs/spec/test-vectors/messages-v1.json`,
    'utf8',
  ),
) as MessageVectors;

/** Text without control characters or only-whitespace, as the server accepts it. */
const isControl = (character: string) => {
  const point = character.codePointAt(0) ?? 0;
  return (
    (point <= 0x1f || (point >= 0x7f && point <= 0x9f)) && character !== '\t' && character !== '\n'
  );
};
const content = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 60 })
  .map((text) => [...text].filter((character) => !isControl(character)).join(''))
  .filter((text) => /[^\s\u0085]/u.test(text));

describe('checkMessage', () => {
  it('follows the message vectors shared with the server', () => {
    expect(vectors.maxLength).toBe(MAX_MESSAGE_LENGTH);
    for (const { input, repeat, valid } of vectors.cases) {
      const text = input.repeat(repeat ?? 1);
      expect(checkMessage(text).ok, `${JSON.stringify(input)} × ${repeat ?? 1}`).toBe(valid);
    }
  });

  it('says what is wrong, counting characters rather than UTF-16 units', () => {
    expect(checkMessage(' \n')).toEqual({ ok: false, problem: 'blank', length: 2 });
    expect(checkMessage('🎮'.repeat(4001))).toEqual({
      ok: false,
      problem: 'tooLong',
      length: 4001,
    });
    expect(checkMessage('a\u0007')).toEqual({ ok: false, problem: 'control', length: 2 });
    expect(checkMessage('🎮'.repeat(4000))).toEqual({ ok: true, length: 4000 });
  });

  test.prop([content])('accepts valid content up to the limit, and refuses one more', (text) => {
    expect(checkMessage(text).ok).toBe(true);
    const longest = [...text.repeat(MAX_MESSAGE_LENGTH)].slice(0, MAX_MESSAGE_LENGTH).join('');
    expect(checkMessage(longest).ok).toBe(true);
    expect(checkMessage(`${longest}${text}`)).toMatchObject({ ok: false, problem: 'tooLong' });
  });

  test.prop([content, fc.integer({ min: 0, max: 0x9f }), fc.nat()])(
    'refuses a control character other than tab and line feed anywhere',
    (text, point, at) => {
      fc.pre((point <= 0x1f || point >= 0x7f) && point !== 0x09 && point !== 0x0a);
      const characters = [...text];
      characters.splice(at % (characters.length + 1), 0, String.fromCodePoint(point));
      expect(checkMessage(characters.join('')).ok).toBe(false);
    },
  );
});
