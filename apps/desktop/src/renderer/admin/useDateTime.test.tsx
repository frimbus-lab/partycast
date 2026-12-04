import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { I18nContext } from '../i18n/context';
import { createTranslator } from '../i18n/translate';
import { useDateTime } from './useDateTime';

const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nContext value={createTranslator('en')}>{children}</I18nContext>
);

describe('useDateTime', () => {
  it('formats Unix seconds as a date and time, and an impossible one as nothing', () => {
    const { result } = renderHook(() => useDateTime(), { wrapper });
    expect(result.current(1_800_000_000)).toMatch(/2027/);
    expect(result.current(Number.NaN)).toBe('');
  });
});
