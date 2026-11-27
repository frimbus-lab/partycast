import { describe, expect, it } from 'vitest';

import type { CustomFont } from '../../shared/fonts';
import { DEFAULT_APPEARANCE } from '../../shared/settings';
import { BASE_THEMES } from '../../shared/themes/builtin-files';
import { colorRoles } from '../../shared/themes/tokens';
import { exportedTheme } from './exported-theme';
import { applyAppearance } from './useAppearance';
import { appearanceVariables, fontStack } from './variables';

const dark = BASE_THEMES.dark;
const font: CustomFont = { id: 'f'.repeat(64), family: 'Inter', format: 'woff2' };

describe('appearanceVariables', () => {
  it('sets every colour role from the theme, and nothing it did not validate', () => {
    const variables = appearanceVariables(dark, DEFAULT_APPEARANCE, []);
    for (const [, , token] of colorRoles()) {
      expect(variables[`--color-${token.css}`]).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(variables['--color-night']).toBe(dark.colors.background.app);
    expect(variables['--text-md']).toBe('1rem');
    expect(variables['--radius-md']).toBe('10px');
    expect(variables['--glow']).toBe('rgb(245 184 65 / 12%)');
    expect(appearanceVariables(BASE_THEMES.light, DEFAULT_APPEARANCE, [])['--glow']).toBe(
      'transparent',
    );
  });

  it('quotes family names and leaves generic families bare', () => {
    expect(fontStack(['Figtree Variable', 'system-ui', 'sans-serif'])).toBe(
      '"Figtree Variable", system-ui, sans-serif',
    );
  });

  it('uses the fonts and accent the person chose', () => {
    const appearance = {
      ...DEFAULT_APPEARANCE,
      uiFont: `custom:${font.id}` as const,
      codeFont: 'system' as const,
      accent: '#3366ff',
    };
    const variables = appearanceVariables(dark, appearance, [font]);
    expect(variables['--font-body']).toMatch(
      /^"pcfont-f{16}", "Figtree Variable".*var\(--font-emoji\)$/,
    );
    expect(variables['--font-mono']).toBe('ui-monospace, monospace');
    expect(variables['--color-accent']).toBe('#3366ff');
    const missing = { ...appearance, uiFont: `custom:${'0'.repeat(64)}` as const };
    expect(appearanceVariables(dark, missing, [font])['--font-body']).toMatch(
      /^"Figtree Variable"/,
    );
  });
});

describe('applyAppearance', () => {
  it('sets the scheme, density, motion and text size on the root', () => {
    const root = document.createElement('div');
    applyAppearance(
      root,
      dark,
      { ...DEFAULT_APPEARANCE, textSize: 110, reduceMotion: 'always' },
      [],
    );
    expect(root.dataset).toMatchObject({ theme: 'dark', density: 'cozy', reduceMotion: '' });
    expect(root.style.fontSize).toBe('110%');
    expect(root.style.getPropertyValue('--color-ink')).toBe(dark.colors.text.normal);
    applyAppearance(root, dark, { ...DEFAULT_APPEARANCE, density: 'compact' }, []);
    expect(root.dataset.density).toBe('compact');
    expect(root.dataset.reduceMotion).toBeUndefined();
  });
});

describe('exportedTheme', () => {
  it('keeps at most eight families, the custom font first', () => {
    const many = {
      ...dark,
      fonts: { ...dark.fonts, ui: Array.from({ length: 8 }, (_, i) => `Font ${i}`) },
    };
    const theme = exportedTheme(many, { ...DEFAULT_APPEARANCE, uiFont: `custom:${font.id}` }, [
      font,
    ]);
    expect(theme.fonts.ui).toHaveLength(8);
    expect(theme.fonts.ui[0]).toBe('Inter');
  });

  it('is the theme itself without tweaks', () => {
    expect(exportedTheme(dark, DEFAULT_APPEARANCE, [])).toEqual(dark);
  });

  it('writes the tweaks in, under its own id and name', () => {
    const appearance = {
      ...DEFAULT_APPEARANCE,
      accent: '#3366ff',
      uiFont: `custom:${font.id}` as const,
      codeFont: 'system' as const,
      density: 'compact' as const,
    };
    const theme = exportedTheme(dark, appearance, [font]);
    expect(theme).toMatchObject({
      id: 'partycast-dark-custom',
      name: 'PartyCast Dark custom',
      density: 'compact',
    });
    expect(theme.colors.accent.fill).toBe('#3366ff');
    expect(theme.fonts.ui[0]).toBe('Inter');
    expect(theme.fonts.code).toEqual(['ui-monospace', 'monospace']);
  });
});
