import { describe, expect, it } from 'vitest';

import { INITIAL_CHROME } from '../../shared/window-chrome';
import { readChrome } from './useTheme';

const style = (values: Record<string, string>) => ({
  getPropertyValue: (name: string) => values[name] ?? '',
});

describe('readChrome', () => {
  it('reads the window colours the stylesheet resolves', () => {
    const chrome = readChrome(
      style({
        '--color-night': ' #120F19',
        '--color-titlebar': '#120f19 ',
        '--color-titlebar-symbol': '#F2EDFA',
      }),
    );
    expect(chrome).toEqual(INITIAL_CHROME.dark);
  });

  it('reports nothing when the stylesheet does not define them as #rrggbb', () => {
    expect(readChrome(style({}))).toBeUndefined();
    const named = { '--color-night': 'black', '--color-titlebar': '#000000' };
    expect(readChrome(style({ ...named, '--color-titlebar-symbol': '#ffffff' }))).toBeUndefined();
  });
});
