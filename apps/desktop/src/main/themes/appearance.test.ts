// Tweaks over the built-in themes, checked with the validated themes the main process
// offers: any accent keeps every AA rule the accent roles take part in.

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { DEFAULT_APPEARANCE } from '../../shared/settings';
import { chosenTheme, chosenThemeId, withAccent } from '../../shared/themes/appearance';
import type { Hex } from '../../shared/themes/color';
import { contrastProblems } from '../../shared/themes/contrast';
import { BUILT_IN_THEMES } from './builtins';

const hex = fc
  .tuple(fc.nat(255), fc.nat(255), fc.nat(255))
  .map(([r, g, b]) => `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}` as Hex);

const ACCENT_ROLES = /^(text\.accent|text\.onAccent|accent\.indicator|accent\.onIndicator|pill\.)/;

describe('an accent over a theme', () => {
  test.prop([fc.constantFrom(...BUILT_IN_THEMES), hex])(
    'keeps the accent roles at AA on every built-in theme',
    (theme, accent) => {
      const colors = withAccent(theme.colors, accent);
      expect(colors.accent.fill).toBe(accent);
      const problems = contrastProblems(colors).filter((problem) =>
        ACCENT_ROLES.test(problem.foreground),
      );
      expect(problems).toEqual([]);
      const onSoft = contrastProblems(colors).filter(
        (problem) => problem.background === 'accent.soft',
      );
      expect(onSoft).toEqual([]);
    },
  );

  it('tints the soft accent with it, or keeps the theme’s where the tint would not read', () => {
    const classic = BUILT_IN_THEMES.find((theme) => theme.id === 'partycast-classic');
    const tinted = classic && withAccent(classic.colors, '#22aa55');
    expect(tinted?.accent.soft).not.toBe(classic?.colors.accent.soft);
    const white = {
      ...classic?.colors,
      background: { ...classic?.colors.background, raised: '#ffffff' },
    };
    const kept = classic && withAccent(white as typeof classic.colors, '#ffffff');
    expect(kept?.accent.soft).toBe(classic?.colors.accent.soft);
  });
});

describe('the theme shown', () => {
  const nord = { ...DEFAULT_APPEARANCE, theme: 'nord' };
  const system = {
    ...DEFAULT_APPEARANCE,
    followSystem: true,
    darkTheme: 'nord',
    lightTheme: 'one-light',
  };

  it('is the chosen one, or the system’s dark or light one when following it', () => {
    expect(chosenThemeId(nord, false)).toBe('nord');
    expect(chosenThemeId(system, true)).toBe('nord');
    expect(chosenThemeId(system, false)).toBe('one-light');
    expect(chosenTheme(BUILT_IN_THEMES, system, false)?.name).toBe('One Light');
  });

  it('falls back to the default theme of the scheme when the chosen one is gone', () => {
    const gone = { ...system, lightTheme: 'removed' };
    expect(chosenTheme(BUILT_IN_THEMES, gone, false)?.id).toBe('partycast-light');
    expect(chosenTheme(BUILT_IN_THEMES, { ...nord, theme: 'removed' }, true)?.id).toBe(
      'partycast-classic',
    );
    expect(chosenTheme([], nord, true)).toBeUndefined();
  });
});
