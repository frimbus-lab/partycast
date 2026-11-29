// The contrast rules every theme is checked against (WCAG 2.2 AA): 4.5:1 for text, 3:1
// for the parts of controls and states people must see (1.4.11). Built-in themes must
// pass all of them, which a test checks; an imported theme that does not gets warnings,
// not a refusal.

import { contrast, type Hex } from './color';
import type { ColorGroup, ThemeColors } from './tokens';

/** A role, as `group.role`, e.g. `text.normal`. */
export type RolePath = `${ColorGroup}.${string}`;

export interface ContrastRule {
  readonly foreground: RolePath;
  readonly background: RolePath;
  readonly ratio: number;
}

export const AA_TEXT = 4.5;
export const AA_NON_TEXT = 3;
export const AAA_TEXT = 7;

const BACKGROUNDS: readonly RolePath[] = [
  'background.app',
  'background.rail',
  'background.sidebar',
  'background.main',
  'background.raised',
];
const PANELS: readonly RolePath[] = ['background.sidebar', 'background.main', 'background.raised'];
const CODE: readonly RolePath[] = [
  'code.keyword',
  'code.string',
  'code.number',
  'code.comment',
  'code.title',
  'code.type',
  'code.attribute',
  'code.meta',
  'code.addition',
  'code.deletion',
];

const rule = (foreground: RolePath, background: RolePath, ratio: number): ContrastRule => ({
  foreground,
  background,
  ratio,
});
const on = (foregrounds: readonly RolePath[], backgrounds: readonly RolePath[], ratio: number) =>
  foregrounds.flatMap((foreground) =>
    backgrounds.map((background) => rule(foreground, background, ratio)),
  );

const TEXT_RULES: readonly ContrastRule[] = [
  ...on(
    [
      'text.normal',
      'text.muted',
      'text.accent',
      'status.danger',
      'status.online',
      'status.warning',
      'status.live',
    ],
    BACKGROUNDS,
    AA_TEXT,
  ),
  // The soft accent is behind chosen rows and hovered menu items, which show these too.
  ...on(['text.normal', 'text.muted', 'text.accent', 'status.danger'], ['accent.soft'], AA_TEXT),
  rule('text.onAccent', 'accent.fill', AA_TEXT),
  rule('accent.onIndicator', 'accent.indicator', AA_TEXT),
  rule('text.normal', 'status.dangerSurface', AA_TEXT),
  ...on(
    ['text.normal', 'text.muted'],
    ['code.surface', 'mention.highlight', 'mention.message'],
    AA_TEXT,
  ),
  ...on(['text.accent'], ['mention.surface', 'mention.message'], AA_TEXT),
  rule('pill.text', 'pill.background', AA_TEXT),
  ...on(CODE, ['code.surface'], AA_TEXT),
  rule('text.muted', 'titleBar.background', AA_TEXT),
];

const NON_TEXT_RULES: readonly ContrastRule[] = [
  ...on(['field.border'], PANELS, AA_NON_TEXT),
  ...on(
    ['accent.indicator'],
    ['background.app', 'background.rail', 'background.sidebar', 'background.main', 'accent.soft'],
    AA_NON_TEXT,
  ),
  rule('field.border', 'mention.message', AA_NON_TEXT),
  ...on(
    ['status.online', 'status.danger', 'status.warning', 'text.muted'],
    ['background.sidebar'],
    AA_NON_TEXT,
  ),
  // The ring shows on every surface a control can sit on, the title bar's included.
  ...on(
    ['accent.focus'],
    [...PANELS, 'background.app', 'background.rail', 'accent.soft', 'titleBar.background'],
    AA_NON_TEXT,
  ),
  rule('titleBar.symbol', 'titleBar.background', AA_NON_TEXT),
];

/** Every rule a theme must meet for WCAG AA. */
export const AA_RULES: readonly ContrastRule[] = [...TEXT_RULES, ...NON_TEXT_RULES];

/** Body text at AAA (7:1) on every background: what the high-contrast theme meets. */
export const AAA_BODY_RULES: readonly ContrastRule[] = on(
  ['text.normal', 'text.muted'],
  BACKGROUNDS,
  AAA_TEXT,
);

export interface ContrastProblem extends ContrastRule {
  /** The ratio the theme has, rounded down to two decimals. */
  readonly actual: number;
}

export function colorAt(colors: ThemeColors, path: RolePath): Hex {
  const [group, role] = path.split('.') as [ColorGroup, string];
  return (colors[group] as Readonly<Record<string, string>>)[role] as Hex;
}

/** The rules `colors` misses, with the ratio each has. */
export function contrastProblems(
  colors: ThemeColors,
  rules: readonly ContrastRule[] = AA_RULES,
): ContrastProblem[] {
  return rules.flatMap((check) => {
    const actual = contrast(colorAt(colors, check.foreground), colorAt(colors, check.background));
    return actual >= check.ratio ? [] : [{ ...check, actual: Math.floor(actual * 100) / 100 }];
  });
}
