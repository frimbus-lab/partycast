# Themes

A PartyCast theme is a JSON file of typed design tokens: colour roles, fonts, text
sizes, density and corner radii ([ADR 0011](adr/0011-the-client-is-the-users-home.md)).
It is data, not CSS. The app parses every value, so a theme cannot carry `url()`,
selectors or script, and is safe to share. This page is for theme authors and for AI
agents writing themes.

The built-in themes are files of the same format, in
[`apps/desktop/themes`](../apps/desktop/themes). [`theme.schema.json`](theme.schema.json)
is the JSON Schema of a theme file. Point `$schema` at it, and editors complete and
check the keys as you type.

## Rules

1. **No CSS.** Colours are `#rrggbb`, `#rgb` or `rgb(r, g, b)`, with no names, alpha or
   functions. Fonts are family names: letters, digits, spaces, `-` and `_`, never
   quotes. Sizes are bounded numbers. The app refuses unknown keys, and the errors say
   which key and why.
2. **Contrast.** Every built-in theme meets WCAG 2.2 AA, and so should yours:
   - 4.5:1 for text;
   - 3:1 for field borders, indicators, focus rings and status marks.

   The table below gives the ratio each role must reach. The app still imports a theme
   that misses one, but it lists every pair that does. `mise run theme:check` fails on
   them, so fix them before you share the theme.
3. **Both schemes.** A theme is either `dark` or `light`. People can follow their
   system's preference, with one dark and one light theme. If yours suits both, ship a
   pair, as Catppuccin Mocha and Latte do.
4. **Leave out what you do not change.** Every role and setting is optional. A missing
   one comes from PartyCast Dark or PartyCast Light, matching the `scheme`. Roles added
   later, such as `status.warning`, instead take the value of a role your theme already
   has (the table says which), so they keep its palette and its contrast. A theme
   written today keeps working when new roles are added.

## Checking a theme

```sh
mise run theme:check path/to/my-theme.json
```

It runs the checks the app runs on import: JSON, the schema, text sizes that grow
(`xs` < `sm` < `md` < `lg` < `xl`), and every contrast rule. It exits with 0 only when
the theme is valid and meets AA. Each error names the key, for example
`colors.text.normal: a colour: #rrggbb, #rgb or rgb(r, g, b)`. Each contrast problem
names the pair, for example `text.muted on background.main: 3.1:1, needs 4.5:1`.

After changing the theme schema in `apps/desktop/src/main/themes/schema.ts`, run
`mise run theme:schema` to regenerate `theme.schema.json`. A test fails until the
committed file matches.

## A theme file

| Key                      | Required | Value                                                                  |
| ------------------------ | -------- | ---------------------------------------------------------------------- |
| `format`                 | yes      | `1`                                                                    |
| `id`                     | yes      | Lower-case letters, digits and `-`, up to 48; it names the file.       |
| `name`                   | yes      | Shown in Settings, up to 48 characters.                                |
| `scheme`                 | yes      | `dark` or `light`.                                                     |
| `author`, `credit`       | no       | Plain text. `credit` says what the colours come from, and its license. |
| `colors`                 | no       | Colour roles by group, from the table below.                           |
| `fonts.ui`, `fonts.code` | no       | Font family names, most preferred first; 1 to 8 each.                  |
| `type`                   | no       | Text sizes in rem: `xs`, `sm`, `md`, `lg`, `xl`.                       |
| `density`                | no       | `cozy` or `compact`.                                                   |
| `radii`                  | no       | Corner radii in pixels: `sm` (0–12), `md` (0–20), `lg` (0–32).         |

Generic families are written bare: `system-ui`, `sans-serif`, `monospace`,
`ui-monospace` and the like. The app never downloads a font. A family that is not
installed falls through to the next one. People can add font files of their own in
Settings > Appearance.

### Colour roles

The app sets each role as the CSS custom property shown, from the validated theme only.
This table is generated from the token table in
`apps/desktop/src/shared/themes/tokens.ts`, and a test keeps it in step.

<!-- tokens:start -->

| Role                   | CSS property                | Contrast it must meet | What it colours                                                                                           |
| ---------------------- | --------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------- |
| `background.app`       | `--color-night`             | —                     | Behind everything: the server rail and the window itself.                                                 |
| `background.sidebar`   | `--color-surface`           | —                     | Channel and member lists, settings navigation.                                                            |
| `background.main`      | `--color-stage`             | —                     | The conversation and other main content.                                                                  |
| `background.raised`    | `--color-raised`            | —                     | Buttons, fields, menus and dialogs.                                                                       |
| `background.line`      | `--color-line`              | —                     | Dividers and quiet borders.                                                                               |
| `background.rail`      | `--color-rail`              | —                     | The server rail, when it differs from the window. Left out, it is `background.app`.                       |
| `background.video`     | `--color-video`             | —                     | Around a stream or camera that does not fill its tile. Dark in light themes too.                          |
| `text.normal`          | `--color-ink`               | 4.5:1                 | Body text. AA (4.5:1) on every background.                                                                |
| `text.muted`           | `--color-ink-muted`         | 4.5:1, 3:1            | Secondary text: times, hints, labels. AA on every background.                                             |
| `text.accent`          | `--color-accent-ink`        | 4.5:1                 | Links and accent-coloured text. AA on every background.                                                   |
| `text.onAccent`        | `--color-on-accent`         | 4.5:1                 | Text on the accent fill. AA on it.                                                                        |
| `accent.fill`          | `--color-accent`            | —                     | Primary buttons and the server token of the open server.                                                  |
| `accent.indicator`     | `--color-indicator`         | 3:1                   | Selected tabs and channels, badges. 3:1 on backgrounds.                                                   |
| `accent.onIndicator`   | `--color-on-indicator`      | 4.5:1                 | Text on the indicator, such as badge counts. AA on it.                                                    |
| `accent.focus`         | `--color-focus`             | 3:1                   | The keyboard focus ring. 3:1 on every background and the title bar.                                       |
| `accent.soft`          | `--color-accent-soft`       | —                     | A quiet accent tint behind the selected channel and chosen rows. Left out, it is `background.raised`.     |
| `field.border`         | `--color-field-border`      | 3:1                   | Borders of inputs and other controls. 3:1 on backgrounds.                                                 |
| `status.online`        | `--color-live`              | 4.5:1, 3:1            | Online presence and a healthy connection. AA on backgrounds.                                              |
| `status.danger`        | `--color-danger`            | 4.5:1, 3:1            | Errors and destructive actions. AA on backgrounds.                                                        |
| `status.dangerSurface` | `--color-danger-surface`    | —                     | Behind error notes and banners.                                                                           |
| `status.warning`       | `--color-warning`           | 4.5:1, 3:1            | Warnings and states in between, such as reconnecting. AA on backgrounds. Left out, it is `status.danger`. |
| `status.live`          | `--color-on-air`            | 4.5:1                 | Live streams: LIVE badges and who is sharing. AA on backgrounds. Left out, it is `status.danger`.         |
| `mention.surface`      | `--color-mention-surface`   | —                     | Behind a mention of the reader.                                                                           |
| `mention.message`      | `--color-mention-message`   | —                     | Behind a message that mentions the reader.                                                                |
| `mention.highlight`    | `--color-highlight-surface` | —                     | Behind a message jumped to.                                                                               |
| `pill.background`      | `--color-pill`              | —                     | The "new messages" pill.                                                                                  |
| `pill.text`            | `--color-on-pill`           | 4.5:1                 | Text on the pill. AA on it.                                                                               |
| `code.surface`         | `--color-code-surface`      | —                     | Behind inline code and code blocks.                                                                       |
| `code.keyword`         | `--color-code-keyword`      | 4.5:1                 | Keywords. AA on the code surface.                                                                         |
| `code.string`          | `--color-code-string`       | 4.5:1                 | Strings. AA on the code surface.                                                                          |
| `code.number`          | `--color-code-number`       | 4.5:1                 | Numbers and literals. AA on the code surface.                                                             |
| `code.comment`         | `--color-code-comment`      | 4.5:1                 | Comments. AA on the code surface.                                                                         |
| `code.title`           | `--color-code-title`        | 4.5:1                 | Function and class names. AA on the code surface.                                                         |
| `code.type`            | `--color-code-type`         | 4.5:1                 | Types and built-ins. AA on the code surface.                                                              |
| `code.attribute`       | `--color-code-attribute`    | 4.5:1                 | Attributes and properties. AA on the code surface.                                                        |
| `code.meta`            | `--color-code-meta`         | 4.5:1                 | Preprocessor and meta. AA on the code surface.                                                            |
| `code.addition`        | `--color-code-addition`     | 4.5:1                 | Added lines in a diff. AA on the code surface.                                                            |
| `code.deletion`        | `--color-code-deletion`     | 4.5:1                 | Removed lines in a diff. AA on the code surface.                                                          |
| `titleBar.background`  | `--color-titlebar`          | —                     | The window header and behind the native window buttons.                                                   |
| `titleBar.symbol`      | `--color-titlebar-symbol`   | 3:1                   | The native window buttons. 3:1 on the title bar.                                                          |

<!-- tokens:end -->

## A full example

A complete dark theme. Every role is set, so nothing comes from the base theme. It
passes `mise run theme:check`, and a test checks that too.

```json
{
  "$schema": "https://raw.githubusercontent.com/frimbus-lab/partycast/main/docs/theme.schema.json",
  "format": 1,
  "id": "midnight-harbour",
  "name": "Midnight Harbour",
  "scheme": "dark",
  "author": "A PartyCast user",
  "colors": {
    "background": {
      "app": "#0b1220",
      "sidebar": "#111a2b",
      "main": "#152033",
      "raised": "#1d2a42",
      "line": "#2c3b57",
      "rail": "#0b1220",
      "video": "#0a0f1a"
    },
    "text": {
      "normal": "#f2edfa",
      "muted": "#b6adcc",
      "accent": "#6fd9b9",
      "onAccent": "#06140f"
    },
    "accent": {
      "fill": "#4cc2a0",
      "indicator": "#4cc2a0",
      "onIndicator": "#06140f",
      "focus": "#8fd3ff",
      "soft": "#1d2a42"
    },
    "field": {
      "border": "#8a80a8"
    },
    "status": {
      "online": "#6ad8a8",
      "danger": "#ff9486",
      "dangerSurface": "#3a1c24",
      "warning": "#f5b866",
      "live": "#ff8fb3"
    },
    "mention": {
      "surface": "#3a3216",
      "message": "#1c2433",
      "highlight": "#1f3047"
    },
    "pill": {
      "background": "#4cc2a0",
      "text": "#06140f"
    },
    "code": {
      "surface": "#0f1828",
      "keyword": "#e79cf7",
      "string": "#9ad98f",
      "number": "#f5b866",
      "comment": "#9d94b5",
      "title": "#86c7ff",
      "type": "#6fd6d0",
      "attribute": "#ffa58f",
      "meta": "#c3b2ff",
      "addition": "#7fdc9a",
      "deletion": "#ff9486"
    },
    "titleBar": {
      "background": "#0b1220",
      "symbol": "#f2edfa"
    }
  },
  "fonts": {
    "ui": ["Figtree Variable", "system-ui", "sans-serif"],
    "code": [
      "ui-monospace",
      "Cascadia Mono",
      "SF Mono",
      "Menlo",
      "Consolas",
      "DejaVu Sans Mono",
      "monospace"
    ]
  },
  "type": {
    "xs": 0.75,
    "sm": 0.875,
    "md": 1,
    "lg": 1.25,
    "xl": 2
  },
  "density": "cozy",
  "radii": {
    "sm": 4,
    "md": 8,
    "lg": 14
  }
}
```

## Tweaks and files

On top of any theme, people choose an accent colour, the text and code fonts, a text
size from 90% to 125%, density, and whether to reduce motion. When they pick an accent,
the app derives the accent text, the indicator and the text on each so that they keep
AA. Settings > Appearance imports a theme file and exports the theme as it looks,
tweaks included. A theme with the id of a built-in theme cannot be imported; change
its `id`. If the theme someone chose is gone, such as an imported theme they
removed, the app shows the default theme of its scheme instead: PartyCast Classic for
dark, PartyCast Light for light.

## Built-in themes

PartyCast Classic, PartyCast Dark, PartyCast Light and High Contrast are PartyCast's
own. PartyCast Classic, the default for new installs, brings back the violet palette of
an earlier prototype: compact, in the system's own font. High Contrast meets WCAG AAA
(7:1) for body text. The others adapt popular terminal colour schemes: only the colours
that missed AA were adjusted. Each file's `credit` names its source
and license, and [`NOTICE`](../NOTICE) carries the copyright notices.
