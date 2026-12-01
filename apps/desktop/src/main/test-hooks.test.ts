import { describe, expect, it } from 'vitest';

import { testHooksAllowed } from '../shared/api';
import { testHooksFor } from './test-hooks';

describe('the end-to-end test hooks', () => {
  it('are never allowed in a packaged build', () => {
    expect(testHooksFor({ isPackaged: true })).toBe(false);
    expect(testHooksFor({ isPackaged: false })).toBe(true);
  });

  it('are allowed in the renderer only on an answer of exactly true', () => {
    expect(testHooksAllowed(true)).toBe(true);
    for (const answer of [false, 'true', 1, undefined, null, {}]) {
      expect(testHooksAllowed(answer)).toBe(false);
    }
  });
});
