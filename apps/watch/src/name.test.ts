import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { checkName, NAME_LIMIT } from './name';

/** The shared name vectors, which the server's and the desktop app's tests check too. */
const VECTORS = JSON.parse(
  readFileSync(join(process.cwd(), '../../docs/spec/test-vectors/names-v1.json'), 'utf8'),
) as {
  readonly maxLength: number;
  readonly names: readonly { readonly input: string; readonly name: string | null }[];
};

/** One character that is not white space and draws something. */
const visible = fc.constantFrom('a', 'Z', 'ç', 'ã', '7', '-', '😀', '漢', '.');

describe('the name a guest watches under', () => {
  it('follows the server’s rule, case by case (names-v1.json)', () => {
    expect(NAME_LIMIT).toBe(VECTORS.maxLength);
    for (const { input, name } of VECTORS.names) {
      const checked = checkName(input);
      expect(checked.ok ? checked.name : null, JSON.stringify(input)).toBe(name);
    }
  });

  test.prop([fc.array(visible, { minLength: 1, maxLength: NAME_LIMIT })])(
    'is accepted with 1 to 32 visible characters',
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

  it.each(['', '   ', '\t\n', '　'])('is refused when empty: %j', (input) => {
    expect(checkName(input)).toEqual({ ok: false, problem: 'empty' });
  });

  it.each(['a\u0000b', 'a\tb', 'a\u007fb', 'Ana⠀', 'Ana​', 'a‮b', 'a⁦b'])(
    'is refused with a character that draws nothing or turns text around: %j',
    (input) => {
      expect(checkName(input)).toEqual({ ok: false, problem: 'hidden' });
    },
  );

  it('is refused when made only of emoji joiners', () => {
    expect(checkName('‍️')).toEqual({ ok: false, problem: 'blank' });
  });
});
