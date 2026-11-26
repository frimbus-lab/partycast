import { describe, expect, it } from 'vitest';

import { HIDDEN_SPOILER, plainText } from './plain';

const names = { mention: (id: number) => (id === 2 ? 'Bruno' : 'someone') };

describe('plainText', () => {
  it('drops formatting, names mentions and keeps spoilers hidden', () => {
    expect(
      plainText(
        '**hi** <@2> <@3> `x`\n> ||secret|| https://a.example <t:5:R>\n```\ncode\n```',
        names,
        [2],
      ),
    ).toBe(`hi @Bruno <@3> x ${HIDDEN_SPOILER} https://a.example <t:5:R> code`);
  });
});
