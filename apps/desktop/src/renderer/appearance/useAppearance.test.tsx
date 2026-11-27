import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useSystemDark } from './useAppearance';

describe('useSystemDark', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the system’s preference as it changes', () => {
    let listener: () => void = () => undefined;
    const query = {
      matches: false,
      addEventListener: (_: string, next: () => void) => {
        listener = next;
      },
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('matchMedia', () => query);
    const { result, unmount } = renderHook(() => useSystemDark());
    expect(result.current).toBe(false);
    query.matches = true;
    act(() => listener());
    expect(result.current).toBe(true);
    unmount();
    expect(query.removeEventListener).toHaveBeenCalled();
  });

  it('takes dark where the system cannot say', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(renderHook(() => useSystemDark()).result.current).toBe(true);
  });
});
