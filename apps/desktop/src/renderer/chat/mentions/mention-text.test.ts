import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { fromWire, localMentions, shiftMentions, toWire } from './mention-text';

const NAMES = new Map([
  [1, 'Ana'],
  [2, 'Bruno'],
  [3, 'Zé Carlos'],
  [4, 'Ana Clara'],
]);
const nickname = (id: number) => NAMES.get(id);

describe('mentions in the composer', () => {
  it('send each mention as the member chosen at its place, whatever their names', () => {
    const mentions = [
      { id: 5, name: 'Rafa', start: 0 },
      { id: 6, name: 'Rafa', start: 10 },
    ];
    expect(toWire('@Rafa and @Rafa!', mentions)).toBe('<@5> and <@6>!');
    expect(toWire('@Rafa and @Rafa!', [...mentions].reverse())).toBe('<@5> and <@6>!');
    expect(toWire('@Rafx and @Rafa', mentions)).toBe('@Rafx and <@6>');
  });

  it('move mentions with the text around them, and forget those that were edited', () => {
    const mentions = [
      { id: 5, name: 'Rafa', start: 3 },
      { id: 6, name: 'Rafa', start: 13 },
    ];
    expect(shiftMentions('hi @Rafa and @Rafa', 'oh hi @Rafa and @Rafa', mentions)).toEqual([
      { id: 5, name: 'Rafa', start: 6 },
      { id: 6, name: 'Rafa', start: 16 },
    ]);
    expect(shiftMentions('hi @Rafa and @Rafa', 'hi @Rafa or @Rafa', mentions)).toEqual([
      { id: 5, name: 'Rafa', start: 3 },
      { id: 6, name: 'Rafa', start: 12 },
    ]);
    expect(shiftMentions('hi @Rafa and @Rafa', 'hi @Raf and @Rafa', mentions)).toEqual([
      { id: 6, name: 'Rafa', start: 12 },
    ]);
  });

  it('shows the mentions of sent content as names at their places, keeping the rest as written', () => {
    const { text, mentions } = fromWire(
      '<@1> and <@3>, not <@9> or <@2>; <@1>',
      [1, 3, 9],
      nickname,
    );
    expect(text).toBe('@Ana and @Zé Carlos, not <@9> or <@2>; @Ana');
    expect(mentions).toEqual([
      { id: 1, name: 'Ana', start: 0 },
      { id: 3, name: 'Zé Carlos', start: 9 },
      { id: 1, name: 'Ana', start: 39 },
    ]);
    expect(toWire(text, mentions)).toBe('<@1> and <@3>, not <@9> or <@2>; <@1>');
  });

  it('resolve the mentions of unsent content from the members known, each once', () => {
    const known = (id: number) => NAMES.has(id);
    expect(localMentions('<@3> hi <@1>, <@9>, <@1> and <@0>', known)).toEqual([3, 1]);
    expect(localMentions('no mentions here', known)).toEqual([]);
  });

  it('keep text that only looks like a mention', () => {
    const mentions = [{ id: 1, name: 'Ana', start: 4 }];
    expect(toWire('see @Ana', mentions)).toBe('see <@1>');
    expect(toWire('mail@Ana', [{ id: 1, name: 'Ana', start: 4 }])).toBe('mail<@1>');
    expect(toWire('no mentions', [])).toBe('no mentions');
  });

  const part = fc.oneof(
    fc.record({ mention: fc.constantFrom(1, 2, 3) }),
    fc.record({ text: fc.string({ maxLength: 12 }).filter((text) => !/[@<]/.test(text)) }),
  );

  test.prop([fc.array(part, { maxLength: 8 })])(
    'round-trips sent content through the composer unchanged',
    (parts) => {
      // A mention stands as a word: spaces around it, as the suggestions insert it.
      const content = parts
        .map((piece) => ('mention' in piece ? ` <@${piece.mention}> ` : piece.text))
        .join('');
      const mentioned = parts.flatMap((piece) => ('mention' in piece ? [piece.mention] : []));
      const shown = fromWire(content, mentioned, nickname);
      expect(toWire(shown.text, shown.mentions)).toBe(content);
    },
  );
});
