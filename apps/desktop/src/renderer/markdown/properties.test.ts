// Properties of the parser that hold for any input, as in the reference parser's
// `properties.rs`, including that its work is linear in its input, counted in steps.

import { fc, test } from '@fast-check/vitest';
import type { MarkdownInline } from '@partycast/protocol';
import { describe, expect } from 'vitest';

import { MAX_DEPTH } from './emphasis';
import { escapeMarkdown, parseMessage } from './parse';
import { countedWork } from './work';

/** Text dense in the characters the syntax gives meaning to. */
const markup = fc
  .array(
    fc.constantFrom(
      '*',
      '**',
      '_',
      '~~',
      '||',
      '`',
      '```',
      '\\',
      '> ',
      '\n',
      '<@1>',
      '<t:1:R>',
      'https://a.b/(c)',
      ' ',
      'a',
      'é',
      '𝒜',
      '<',
      ')',
    ),
    { maxLength: 40 },
  )
  .map((pieces) => pieces.join(''));

/** Any text: markup, any code points, or any UTF-16 units including lone surrogates. */
const anyText = fc.oneof(markup, fc.string({ unit: 'grapheme' }), fc.string({ unit: 'binary' }));

/**
 * Checks that text nodes are merged and non-empty, that spans are non-empty and stay on
 * one line, and returns the deepest nesting found.
 */
function deepest(nodes: readonly MarkdownInline[], depth: number): number {
  let result = depth;
  nodes.forEach((node, index) => {
    if (node.type === 'text') {
      expect(node.text).not.toBe('');
      expect(nodes[index - 1]?.type).not.toBe('text');
    } else if ('children' in node) {
      expect(node.children).not.toHaveLength(0);
      expect(node.children.some((child) => child.type === 'lineBreak')).toBe(false);
      result = Math.max(result, deepest(node.children, depth + 1));
    }
  });
  return result;
}

describe('parseMessage properties', () => {
  test.prop([anyText])('never throws, and builds well-formed trees', (text) => {
    for (const block of parseMessage(text)) {
      if (block.type === 'codeBlock') {
        expect(block.language).not.toBe('');
      } else {
        expect(deepest(block.children, 0)).toBeLessThanOrEqual(MAX_DEPTH);
      }
    }
  });

  test.prop([anyText])('shows escaped text exactly as written', (text) => {
    const children: MarkdownInline[] = [];
    text.split('\n').forEach((line, number) => {
      if (number > 0) {
        children.push({ type: 'lineBreak' });
      }
      if (line !== '') {
        children.push({ type: 'text', text: line });
      }
    });
    expect(parseMessage(escapeMarkdown(text))).toStrictEqual([{ type: 'paragraph', children }]);
  });

  test.prop([fc.integer({ min: 1, max: 6 }), fc.stringMatching(/^[a-z]{1,8}$/)])(
    'stops nesting at the limit',
    (count, word) => {
      // Distinct runs, each with the levels it adds: 2, 3, 4, 5, 6, 7.
      const open = ['***', '~~', '**', '||', '*', '_'].slice(0, count).join('');
      const close = [...open].reverse().join('');
      const [block, ...rest] = parseMessage(`${open}${word}${close}`);
      expect(rest).toHaveLength(0);
      expect(block?.type).toBe('paragraph');
      const children = block?.type === 'paragraph' ? block.children : [];
      expect(deepest(children, 0)).toBe(Math.min(count + 1, MAX_DEPTH));
    },
  );
});

/** Inputs that would make a careless parser quadratic or worse, `length` characters long. */
function adversarial(length: number): Record<string, string> {
  const fill = (piece: string) => piece.repeat(Math.ceil(length / piece.length)).slice(0, length);
  return {
    'a link and a run of )': `https://a${')'.repeat(length - 9)}`,
    'a link and a run of (': `https://a${'('.repeat(length - 9)}`,
    'links after letters': fill('ahttps://'),
    'a run of *': fill('*'),
    'a run of _': fill('_'),
    'a run of |': fill('|'),
    'a run of backticks': fill('`'),
    'backtick runs of growing length': Array.from({ length: 90 }, (_, n) => '`'.repeat(n))
      .join('a')
      .slice(0, length),
    'alternating openers': fill('*a **b ~~c ||d _e '),
    'pipes and spaces': fill('|| '),
    'a < flood': fill('<'),
    'unclosed mentions': fill('<@1'),
    'unclosed time tokens': fill('<t:1:'),
    'unclosed fences': fill('```\n'),
    'fences with long languages': fill('```aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n'),
    quotes: fill('> *a\n'),
    backslashes: fill('\\'),
    'spaces before a fence': `\`\`\`${' '.repeat(length - 4)}a`,
  };
}

describe('parseMessage on huge input', () => {
  // Far beyond what a server may send, as a hostile one might: no line has a node limit.
  test.prop(
    [
      fc.constantFrom('<@1>', '`a`', 'https://a.b ', '\\*', '*a* ', '||b|| '),
      fc.integer({ min: 150_000, max: 250_000 }),
    ],
    { numRuns: 3 },
  )('never throws, however many nodes a line makes', (piece, times) => {
    const blocks = parseMessage(piece.repeat(times));
    expect(blocks).toHaveLength(1);
  });
});

/**
 * Most steps a UTF-16 unit may take, and steps any parse may take besides: a `<` looks at
 * most 18 units ahead for a tag's end, and every unit takes a few steps of its own.
 */
const STEPS_PER_UNIT = 32;
const STEPS_PER_PARSE = 64;

/** Backtick runs of lengths 1, 2, 3… and back to 1 after `cycle`, with `gap` between them. */
function backtickRuns(length: number, cycle: number, gap: string): string {
  let text = '';
  for (let run = 1; text.length + run + gap.length <= length; run = (run % cycle) + 1) {
    text += '`'.repeat(run) + gap;
  }
  return text;
}

/** Inputs built to defeat a naive parser, up to 60,000 units, as a hostile server may send. */
const hostile = fc.oneof(
  fc
    .tuple(fc.constantFrom(...Object.keys(adversarial(10))), fc.integer({ min: 10, max: 60_000 }))
    .map(([name, length]) => adversarial(length)[name] ?? ''),
  fc
    .tuple(
      fc.integer({ min: 1, max: 60_000 }),
      fc.integer({ min: 1, max: 1_000 }),
      fc.constantFrom('', ' ', 'a ', '\n'),
    )
    .map(([length, cycle, gap]) => backtickRuns(length, cycle, gap)),
  fc.tuple(markup, fc.integer({ min: 0, max: 1_500 })).map(([text, times]) => text.repeat(times)),
);

describe('parseMessage work', () => {
  // Linear by construction, so a quadratic term of any size fails once the input is long
  // enough, and it cannot flake: the steps of a parse are counted (work.ts), not timed.
  test.prop([hostile])('is linear in the input', (input) => {
    const { steps } = countedWork(() => parseMessage(input));
    expect(steps).toBeGreaterThanOrEqual(input.length);
    expect(steps).toBeLessThanOrEqual(STEPS_PER_UNIT * input.length + STEPS_PER_PARSE);
  });
});
