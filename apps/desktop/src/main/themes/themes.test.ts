import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { contrast } from '../../shared/themes/color';
import { AAA_BODY_RULES, contrastProblems } from '../../shared/themes/contrast';
import { colorRoles } from '../../shared/themes/tokens';
import { BASE_THEMES, BUILT_IN_THEMES } from './builtins';
import { checkTheme, checkThemeValue, MAX_THEME_BYTES } from './validate';

const minimal = { format: 1, id: 'mine', name: 'Mine', scheme: 'dark' } as const;
const check = (value: unknown) => checkThemeValue(value, BASE_THEMES);

describe('the built-in themes', () => {
  it('include PartyCast Classic, Dark and Light, high contrast, and four of each scheme', () => {
    const ids = BUILT_IN_THEMES.map((theme) => theme.id);
    expect(ids[0]).toBe('partycast-classic');
    expect(ids).toEqual(
      expect.arrayContaining(['partycast-dark', 'partycast-light', 'high-contrast']),
    );
    for (const scheme of ['dark', 'light']) {
      const others = BUILT_IN_THEMES.filter(
        (theme) =>
          theme.scheme === scheme &&
          !theme.id.startsWith('partycast-') &&
          theme.id !== 'high-contrast',
      );
      expect(others.length).toBeGreaterThanOrEqual(4);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(BUILT_IN_THEMES.map((theme) => [theme.name, theme] as const))(
    '%s passes WCAG AA for text and controls',
    (_, theme) => {
      expect(contrastProblems(theme.colors)).toEqual([]);
    },
  );

  it('give credit for every theme based on another', () => {
    for (const theme of BUILT_IN_THEMES) {
      const own = theme.id.startsWith('partycast-') || theme.id === 'high-contrast';
      expect(own || /License/.test(theme.credit ?? '')).toBe(true);
    }
  });

  it('have high contrast meet AAA for body text', () => {
    const high = BUILT_IN_THEMES.find((theme) => theme.id === 'high-contrast');
    expect(high && contrastProblems(high.colors, AAA_BODY_RULES)).toEqual([]);
  });
});

describe('a theme file', () => {
  it('may name only its scheme, taking everything else from the built-in base', () => {
    const result = check(minimal);
    const { background, accent, status } = BASE_THEMES.dark.colors;
    expect(result.ok && result.theme.colors).toEqual({
      ...BASE_THEMES.dark.colors,
      background: { ...background, rail: background.app },
      accent: { ...accent, soft: background.raised },
      status: { ...status, warning: status.danger, live: status.danger },
    });
    expect(result.ok && result.inherited).toHaveLength(colorRoles().length);
  });

  it('fills a role added later from the role it inherits, in the same theme', () => {
    const result = check({
      ...minimal,
      colors: { background: { app: '#000000', raised: '#202020' }, status: { danger: '#ff8080' } },
    });
    const colors = result.ok ? result.theme.colors : undefined;
    expect(colors?.background.rail).toBe('#000000');
    expect(colors?.accent.soft).toBe('#202020');
    expect(colors?.status.warning).toBe('#ff8080');
    expect(colors?.status.live).toBe('#ff8080');
    expect(result.ok && result.contrast).toEqual([]);
  });

  it('keeps a role added later when the theme sets it', () => {
    const result = check({ ...minimal, colors: { status: { warning: '#ffb84d' } } });
    expect(result.ok && result.theme.colors.status.warning).toBe('#ffb84d');
    expect(result.ok && result.inherited).not.toContain('status.warning');
  });

  it('may use an id that only starts like a reserved name', () => {
    expect(check({ ...minimal, id: 'con-dark' }).ok).toBe(true);
    expect(check({ ...minimal, id: 'com10' }).ok).toBe(true);
  });

  it('normalizes colours and font names', () => {
    const result = check({
      ...minimal,
      colors: { text: { normal: '#FFF' }, accent: { fill: 'rgb(255, 0, 0)' } },
      fonts: { ui: ['Inter  Display', 'sans-serif'] },
    });
    expect(result.ok && result.theme.colors.text.normal).toBe('#ffffff');
    expect(result.ok && result.theme.colors.accent.fill).toBe('#ff0000');
    expect(result.ok && result.theme.fonts.ui).toEqual(['Inter Display', 'sans-serif']);
  });

  it('warns about contrast, without refusing the theme', () => {
    const result = check({ ...minimal, colors: { text: { muted: '#222222' } } });
    expect(result.ok).toBe(true);
    const problems = result.ok ? result.contrast : [];
    expect(problems.map((problem) => problem.foreground)).toContain('text.muted');
    expect(problems[0]?.actual).toBeLessThan(4.5);
  });

  it.each([
    [
      { ...minimal, colors: { text: { normal: 'url(https://x)' } } },
      'colors.text.normal: a colour',
    ],
    [{ ...minimal, colors: { text: { normal: 'red; } body { x' } } }, 'colors.text.normal'],
    [{ ...minimal, colors: { text: { normal: 'rgb(300, 0, 0)' } } }, 'up to 255'],
    [{ ...minimal, colors: { text: { glow: '#000000' } } }, 'colors.text: unknown key glow'],
    [{ ...minimal, css: 'body {}' }, 'the theme: unknown key css'],
    [{ ...minimal, fonts: { ui: ['"Comic Sans", url(x)'] } }, 'fonts.ui.0: a font family name'],
    [{ ...minimal, id: 'Not An Id' }, 'id: lower-case'],
    [{ ...minimal, id: 'con' }, 'not a reserved name'],
    [{ ...minimal, id: 'lpt9' }, 'not a reserved name'],
    [{ ...minimal, name: 'Bad‮name' }, 'name: plain text'],
    [{ ...minimal, scheme: 'sepia' }, 'scheme'],
    [{ ...minimal, format: 2 }, 'format'],
    [{ ...minimal, type: { md: 1.2, lg: 1.1 } }, 'type: Text sizes must grow'],
    [{ ...minimal, radii: { md: 100 } }, 'radii.md'],
  ])('refuses %j with a clear error', (value, message) => {
    const result = check(value);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.errors.join('\n')).toContain(message);
  });

  it('must be JSON of a bounded size', () => {
    expect(checkTheme('{', BASE_THEMES)).toMatchObject({ ok: false });
    const big = JSON.stringify({ ...minimal, credit: 'x'.repeat(MAX_THEME_BYTES) });
    expect(checkTheme(big, BASE_THEMES)).toEqual({
      ok: false,
      errors: ['The file is larger than 64 KiB.'],
    });
  });

  test.prop([fc.anything()])('either checks out or explains why, whatever it holds', (value) => {
    const result = check(value);
    if (result.ok) {
      for (const [group, role] of colorRoles()) {
        const color = (result.theme.colors[group] as Record<string, string>)[role] ?? '';
        expect(color).toMatch(/^#[0-9a-f]{6}$/);
      }
    } else {
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  test.prop([
    fc.record(
      Object.fromEntries(
        colorRoles().map(([group, role]) => [
          `${group}.${role}`,
          fc.option(fc.stringMatching(/^#[0-9a-f]{6}$/), { nil: undefined }),
        ]),
      ),
    ),
    fc.constantFrom('dark' as const, 'light' as const),
  ])(
    'accepts any colours for any roles, and reports their contrast truthfully',
    (roles, scheme) => {
      const colors: Record<string, Record<string, string>> = {};
      for (const [path, value] of Object.entries(roles)) {
        const [group = '', role = ''] = path.split('.');
        if (value !== undefined) {
          colors[group] = { ...colors[group], [role]: value };
        }
      }
      const result = check({ ...minimal, scheme, colors });
      expect(result.ok).toBe(true);
      for (const problem of result.ok ? result.contrast : []) {
        expect(problem.actual).toBeLessThan(problem.ratio);
      }
      void contrast;
    },
  );
});
