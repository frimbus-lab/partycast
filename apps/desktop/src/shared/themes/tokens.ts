// The colour roles of a theme: each a CSS custom property the stylesheets use, with what
// it colours. The schema (main/themes/schema.ts), the token reference in docs/themes.md
// and the renderer, which sets each property from a validated theme, all read this one
// table, so they cannot drift apart.

export interface ColorToken {
  /** The CSS custom property, without `--color-`. */
  readonly css: string;
  readonly description: string;
  /**
   * A role added after themes were first written: a theme that leaves it out takes this
   * role's value from the same theme, as `group.role`, so it keeps the contrast that
   * role was checked for and the theme's own palette.
   */
  readonly inherits?: string;
}

const token = (css: string, description: string, inherits?: string): ColorToken =>
  inherits === undefined ? { css, description } : { css, description, inherits };

export const COLOR_GROUPS = {
  background: {
    app: token('night', 'Behind everything: the server rail and the window itself.'),
    sidebar: token('surface', 'Channel and member lists, settings navigation.'),
    main: token('stage', 'The conversation and other main content.'),
    raised: token('raised', 'Buttons, fields, menus and dialogs.'),
    line: token('line', 'Dividers and quiet borders.'),
    rail: token('rail', 'The server rail, when it differs from the window.', 'background.app'),
    video: token(
      'video',
      'Around a stream or camera that does not fill its tile. Dark in light themes too.',
    ),
  },
  text: {
    normal: token('ink', 'Body text. AA (4.5:1) on every background.'),
    muted: token('ink-muted', 'Secondary text: times, hints, labels. AA on every background.'),
    accent: token('accent-ink', 'Links and accent-coloured text. AA on every background.'),
    onAccent: token('on-accent', 'Text on the accent fill. AA on it.'),
  },
  accent: {
    fill: token('accent', 'Primary buttons and the server token of the open server.'),
    indicator: token('indicator', 'Selected tabs and channels, badges. 3:1 on backgrounds.'),
    onIndicator: token('on-indicator', 'Text on the indicator, such as badge counts. AA on it.'),
    focus: token('focus', 'The keyboard focus ring. 3:1 on every background and the title bar.'),
    soft: token(
      'accent-soft',
      'A quiet accent tint behind the selected channel and chosen rows.',
      'background.raised',
    ),
  },
  field: {
    border: token('field-border', 'Borders of inputs and other controls. 3:1 on backgrounds.'),
  },
  status: {
    online: token('live', 'Online presence and a healthy connection. AA on backgrounds.'),
    danger: token('danger', 'Errors and destructive actions. AA on backgrounds.'),
    dangerSurface: token('danger-surface', 'Behind error notes and banners.'),
    warning: token(
      'warning',
      'Warnings and states in between, such as reconnecting. AA on backgrounds.',
      'status.danger',
    ),
    live: token(
      'on-air',
      'Live streams: LIVE badges and who is sharing. AA on backgrounds.',
      'status.danger',
    ),
  },
  mention: {
    surface: token('mention-surface', 'Behind a mention of the reader.'),
    message: token('mention-message', 'Behind a message that mentions the reader.'),
    highlight: token('highlight-surface', 'Behind a message jumped to.'),
  },
  pill: {
    background: token('pill', 'The "new messages" pill.'),
    text: token('on-pill', 'Text on the pill. AA on it.'),
  },
  code: {
    surface: token('code-surface', 'Behind inline code and code blocks.'),
    keyword: token('code-keyword', 'Keywords. AA on the code surface.'),
    string: token('code-string', 'Strings. AA on the code surface.'),
    number: token('code-number', 'Numbers and literals. AA on the code surface.'),
    comment: token('code-comment', 'Comments. AA on the code surface.'),
    title: token('code-title', 'Function and class names. AA on the code surface.'),
    type: token('code-type', 'Types and built-ins. AA on the code surface.'),
    attribute: token('code-attribute', 'Attributes and properties. AA on the code surface.'),
    meta: token('code-meta', 'Preprocessor and meta. AA on the code surface.'),
    addition: token('code-addition', 'Added lines in a diff. AA on the code surface.'),
    deletion: token('code-deletion', 'Removed lines in a diff. AA on the code surface.'),
  },
  titleBar: {
    background: token('titlebar', 'The window header and behind the native window buttons.'),
    symbol: token('titlebar-symbol', 'The native window buttons. 3:1 on the title bar.'),
  },
} as const;

export type ColorGroups = typeof COLOR_GROUPS;
export type ColorGroup = keyof ColorGroups;

/** A theme's colours, by group and role, each `#rrggbb`. */
export type ThemeColors = {
  readonly [G in ColorGroup]: { readonly [R in keyof ColorGroups[G]]: string };
};

/** Every role as `[group, role, token]`, in the table's order. */
export function colorRoles(): [group: ColorGroup, role: string, token: ColorToken][] {
  return Object.entries(COLOR_GROUPS).flatMap(([group, roles]) =>
    Object.entries(roles).map(([role, value]): [ColorGroup, string, ColorToken] => [
      group as ColorGroup,
      role,
      value,
    ]),
  );
}

/** The role, as `group.role`, that `path` takes its value from when a theme leaves it out. */
export function inheritedFrom(path: string): string | undefined {
  return colorRoles().find(([group, role]) => `${group}.${role}` === path)?.[2].inherits;
}
