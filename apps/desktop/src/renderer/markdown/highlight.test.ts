import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { answer, type HighlightTree, highlight } from './highlight';

/** The curated languages, each under its name and its common aliases. */
const LANGUAGES = [
  ['javascript', 'js', 'jsx'],
  ['typescript', 'ts', 'tsx'],
  ['python', 'py'],
  ['ruby', 'rb'],
  ['rust', 'rs'],
  ['go', 'golang'],
  ['java'],
  ['kotlin', 'kt'],
  ['swift'],
  ['c', 'h'],
  ['cpp', 'c++', 'hpp'],
  ['csharp', 'cs', 'c#'],
  ['php'],
  ['lua'],
  ['sql'],
  ['json'],
  ['yaml', 'yml'],
  ['toml'],
  ['ini'],
  ['bash', 'sh', 'shell', 'zsh', 'console'],
  ['powershell', 'ps1', 'pwsh'],
  ['xml', 'html', 'svg'],
  ['css'],
  ['scss'],
  ['markdown', 'md'],
  ['diff', 'patch'],
  ['dockerfile', 'docker'],
];
const NAMES = LANGUAGES.flat();

/** The classes of every span in the tree, in document order. */
function classes(tree: HighlightTree | undefined): string[] {
  const found: string[] = [];
  const visit = (nodes: HighlightTree['children']) => {
    for (const node of nodes) {
      if (node.type === 'element') {
        found.push(String(node.properties.className));
        visit(node.children);
      }
    }
  };
  visit(tree?.children ?? []);
  return found;
}

/** All the text in the tree, which must be the code exactly. */
function text(tree: HighlightTree | undefined): string {
  const visit = (nodes: HighlightTree['children']): string =>
    nodes
      .map((node) =>
        node.type === 'text' ? node.value : node.type === 'element' ? visit(node.children) : '',
      )
      .join('');
  return visit(tree?.children ?? []);
}

describe('highlight', () => {
  it('colours keywords, strings and comments', () => {
    const tree = highlight('def hi # greet\n  puts "hi"\nend', 'ruby');
    expect(classes(tree)).toEqual(
      expect.arrayContaining(['hljs-keyword', 'hljs-comment', 'hljs-string']),
    );
    expect(text(tree)).toBe('def hi # greet\n  puts "hi"\nend');
  });

  it.each(NAMES)('knows %s', (name) => {
    expect(highlight('x', name)).toBeDefined();
  });

  it('matches names regardless of case', () => {
    expect(classes(highlight('let x = 1', 'TypeScript'))).toContain('hljs-keyword');
  });

  it.each([undefined, 'brainfuck', 'constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'leaves %s plain',
    (name) => {
      expect(highlight('let x = 1', name)).toBeUndefined();
    },
  );

  test.prop([fc.constantFrom(...NAMES), fc.string({ unit: 'grapheme', maxLength: 200 })])(
    'keeps the code exactly, only adding spans',
    (name, code) => {
      expect(text(highlight(code, name))).toBe(code);
    },
  );
});

describe('answer', () => {
  it('answers a job with its tree', () => {
    const message = answer({ id: 7, code: 'let x', language: 'ts' });
    expect(message).toMatchObject({ type: 'done', id: 7 });
    expect(classes(message.type === 'done' ? message.tree : undefined)).toContain('hljs-keyword');
  });

  it('answers plain when a grammar throws', () => {
    const failing = () => {
      throw new Error('Could not highlight with `Highlight.js`');
    };
    expect(answer({ id: 8, code: 'x', language: 'js' }, failing)).toEqual({
      type: 'done',
      id: 8,
      tree: undefined,
    });
  });
});
