// biome-ignore lint/correctness/noNodejsModules: a test reading the shared vectors; it never ships.
import { readFileSync } from 'node:fs';

import type { MarkdownBlock } from '@partycast/protocol';
import { describe, expect, it } from 'vitest';

import { escapeMarkdown, parseLine, parseMessage } from './parse';

interface MarkdownVectors {
  readonly version: number;
  readonly cases: readonly {
    readonly name: string;
    readonly input: string;
    readonly blocks: MarkdownBlock[];
  }[];
}

const vectors = JSON.parse(
  readFileSync(
    `${import.meta.dirname}/../../../../../docs/spec/test-vectors/markdown-v1.json`,
    'utf8',
  ),
) as MarkdownVectors;

const text = (value: string) => ({ type: 'text', text: value });

describe('parseMessage: the shared vectors (chat.md §6)', () => {
  it('reads version 1 with every case', () => {
    expect(vectors.version).toBe(1);
    expect(vectors.cases).toHaveLength(68);
  });

  it.each(vectors.cases.map((vector) => [vector.name, vector] as const))('%s', (_, vector) => {
    expect(parseMessage(vector.input)).toStrictEqual(vector.blocks);
  });
});

describe('parseMessage', () => {
  it('splits blocks on quotes and fences', () => {
    expect(parseMessage('> q\np\n```c++\nx\n```\n>')).toStrictEqual([
      { type: 'quote', children: [text('q')] },
      { type: 'paragraph', children: [text('p')] },
      { type: 'codeBlock', language: 'c++', code: 'x' },
      { type: 'quote', children: [] },
    ]);
  });

  it('limits language names', () => {
    const long = 'a'.repeat(32);
    expect(parseMessage(`\`\`\`${long}\nx\n\`\`\``)[0]).toMatchObject({ language: long });
    expect(parseMessage(`\`\`\`${long}a\nx\n\`\`\``)[0]?.type).toBe('paragraph');
    expect(parseMessage('``` \tsh \t\nx\n```  \t')[0]).toStrictEqual({
      type: 'codeBlock',
      language: 'sh',
      code: 'x',
    });
  });

  it('defaults time tokens to the short date and time, and reads the longest ids', () => {
    expect(parseLine('<t:5>')).toStrictEqual([{ type: 'time', unix: 5, style: 'f' }]);
    expect(parseLine('<t:999999999999> <@999999999999999>')).toStrictEqual([
      { type: 'time', unix: 999_999_999_999, style: 'f' },
      text(' '),
      { type: 'mention', id: 999_999_999_999_999 },
    ]);
  });

  it.each([
    '<@>',
    '<@x1>',
    '<@1 >',
    '<@9999999999999999>',
    '<@07>',
    '<t:>',
    '<t:1:x>',
    '<t:1:RR>',
    '<t:1:>',
    '<t:1234567890123>',
  ])('keeps %s as text', (input) => {
    expect(parseLine(input)).toStrictEqual([text(input)]);
  });

  it('strips one space around code only when it is not all spaces', () => {
    expect(parseLine('` \t `')).toStrictEqual([{ type: 'code', code: '\t' }]);
    expect(parseLine('` `')).toStrictEqual([{ type: 'code', code: ' ' }]);
  });

  it('finds emphasis around characters outside the Basic Multilingual Plane', () => {
    expect(parseLine('𝒜*b*𝒜')).toStrictEqual([
      text('𝒜'),
      { type: 'italic', children: [text('b')] },
      text('𝒜'),
    ]);
    expect(parseLine('🎮_a_🎮')).toStrictEqual([
      text('🎮'),
      { type: 'italic', children: [text('a')] },
      text('🎮'),
    ]);
  });

  it('accepts lone surrogates, which Rust strings cannot hold', () => {
    expect(parseLine('\ud800*a*\udc00')).toStrictEqual([
      text('\ud800'),
      { type: 'italic', children: [text('a')] },
      text('\udc00'),
    ]);
  });
});

describe('escapeMarkdown', () => {
  it('escapes every ASCII punctuation character and nothing else', () => {
    expect(escapeMarkdown('a*b_c é!')).toBe('a\\*b\\_c é\\!');
    const punctuation = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code))
      .filter((character) => /[!-/:-@[-`{-~]/.test(character))
      .join('');
    expect(punctuation).toHaveLength(32);
    expect(parseMessage(escapeMarkdown(punctuation))).toStrictEqual([
      { type: 'paragraph', children: [text(punctuation)] },
    ]);
  });
});
