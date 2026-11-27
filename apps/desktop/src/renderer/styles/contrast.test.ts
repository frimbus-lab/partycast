// WCAG AA for the theme tokens: 4.5:1 for text, 3:1 for focus rings and state colours
// that are not text. Reads the tokens straight from tokens.css.

// biome-ignore lint/correctness/noNodejsModules: a test reading the stylesheet; it never ships.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { INITIAL_CHROME } from '../../shared/window-chrome';

// Vitest stubs CSS imports, `?raw` included, so the file is read from disk.
const tokens = readFileSync(`${import.meta.dirname}/tokens.css`, 'utf8');

type Theme = Record<string, string>;

function theme(selector: string): Theme {
  const start = tokens.indexOf(selector);
  const block = tokens.slice(tokens.indexOf('{', start) + 1, tokens.indexOf('}', start));
  return Object.fromEntries(
    [...block.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/g)].map((match) => [match[1], match[2]]),
  );
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map((c) =>
    c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const TEXT_PAIRS: [string, string][] = [
  ...['night', 'surface', 'stage', 'raised'].flatMap((background): [string, string][] => [
    ['ink', background],
    ['ink-muted', background],
    ['accent-ink', background],
    ['danger', background],
    ['live', background],
  ]),
  ['on-accent', 'accent'],
  ['on-indicator', 'indicator'],
  ['ink', 'danger-surface'],
  ...['code-surface', 'highlight-surface', 'mention-message'].flatMap(
    (background): [string, string][] => [
      ['ink', background],
      ['ink-muted', background],
    ],
  ),
  ['accent-ink', 'mention-surface'],
  ['on-pill', 'pill'],
  ['accent-ink', 'mention-message'],
  ['live', 'stage'],
  // Syntax colours in code blocks (message.css).
  ...[
    'keyword',
    'string',
    'number',
    'comment',
    'title',
    'type',
    'attribute',
    'meta',
    'addition',
    'deletion',
  ].map((token): [string, string] => [`code-${token}`, 'code-surface']),
  // The app's name in the title bar, and the native window buttons' symbols.
  ['ink-muted', 'titlebar'],
  ['titlebar-symbol', 'titlebar'],
];

/**
 * Graphics a user must see to use the app (WCAG 1.4.11): field boundaries against the
 * panels fields sit on, the selected-server marker and mention badges against the rail
 * and sidebar, and the connection light in each state.
 */
const NON_TEXT_PAIRS: [string, string][] = [
  ...['surface', 'stage', 'raised'].map((background): [string, string] => [
    'field-border',
    background,
  ]),
  ...['night', 'surface', 'stage'].map((background): [string, string] => ['indicator', background]),
  // A hidden spoiler is a bar of the field-border colour.
  ['field-border', 'mention-message'],
  ...['live', 'danger', 'ink-muted'].map((state): [string, string] => [state, 'surface']),
];

describe.each([
  ['dark', ':root[data-theme="dark"]'],
  ['light', ':root[data-theme="light"]'],
] as const)('the %s theme', (name, selector) => {
  const colors = theme(selector);

  it('opens the window in the colours the main process starts with', () => {
    expect(INITIAL_CHROME[name]).toEqual({
      background: colors.night,
      titleBar: colors.titlebar,
      symbol: colors['titlebar-symbol'],
    });
  });

  it.each(TEXT_PAIRS)('gives %s text on %s at least 4.5:1', (text, background) => {
    expect(contrast(colors[text] ?? '', colors[background] ?? '')).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT_PAIRS)('shows %s against %s at 3:1', (mark, background) => {
    expect(contrast(colors[mark] ?? '', colors[background] ?? '')).toBeGreaterThanOrEqual(3);
  });

  it.each(['surface', 'stage', 'raised'])(
    'shows the focus ring against %s at 3:1',
    (background) => {
      expect(contrast(colors.focus ?? '', colors[background] ?? '')).toBeGreaterThanOrEqual(3);
    },
  );
});
