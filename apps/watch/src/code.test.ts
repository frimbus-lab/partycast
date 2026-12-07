import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { codeFromFragment } from './code';

const base32 = fc.stringMatching(/^[a-z2-7]{26}$/);

describe('the code in a watch link', () => {
  test.prop([base32])('is read from the fragment', (code) => {
    expect(codeFromFragment(`#${code}`)).toBe(code);
  });

  it('is read in lower case whatever the case it was written in', () => {
    expect(codeFromFragment('#MFRGGZDFMZTWQ2LKNNWG23TPOB')).toBe('mfrggzdfmztwq2lknnwg23tpob');
  });

  it.each([
    ['no fragment', ''],
    ['an empty fragment', '#'],
    ['one character short', `#${'a'.repeat(25)}`],
    ['one character long', `#${'a'.repeat(27)}`],
    ['digits outside base32', `#${'a'.repeat(25)}0`],
    ['padding', `#${'a'.repeat(24)}==`],
    ['a path after it', `#${'a'.repeat(26)}/x`],
    ['a space', `#${'a'.repeat(25)} `],
  ])('is missing with %s', (_case, fragment) => {
    expect(codeFromFragment(fragment)).toBeUndefined();
  });
});
