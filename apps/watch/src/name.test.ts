import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { checkName, NAME_LIMIT } from './name';

/** One character that is not white space or a control character. */
const visible = fc.constantFrom('a', 'Z', 'ç', 'ã', '7', '-', '😀', '漢', '.');

describe('the name a guest watches under', () => {
  test.prop([fc.array(visible, { minLength: 1, maxLength: NAME_LIMIT })])(
    'is accepted with 1 to 32 characters',
    (characters) => {
      expect(checkName(characters.join(''))).toEqual({ ok: true, name: characters.join('') });
    },
  );

  it('is trimmed', () => {
    expect(checkName('  Ana Clara \n')).toEqual({ ok: true, name: 'Ana Clara' });
  });

  it('counts characters, not UTF-16 units', () => {
    expect(checkName('😀'.repeat(32))).toEqual({ ok: true, name: '😀'.repeat(32) });
    expect(checkName('😀'.repeat(33))).toEqual({ ok: false, problem: 'long' });
  });

  it('is refused when longer than 32 characters after trimming', () => {
    expect(checkName(` ${'a'.repeat(33)} `)).toEqual({ ok: false, problem: 'long' });
  });

  it.each(['', '   ', '\t\n'])('is refused when empty: %j', (input) => {
    expect(checkName(input)).toEqual({ ok: false, problem: 'empty' });
  });

  it.each(['a\u0000b', 'a\tb', 'a\u001bb', 'a\u007fb', 'a\u0085b'])(
    'is refused with a control character: %j',
    (input) => {
      expect(checkName(input)).toEqual({ ok: false, problem: 'control' });
    },
  );
});
