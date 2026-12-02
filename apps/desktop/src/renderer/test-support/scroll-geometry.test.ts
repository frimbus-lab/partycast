import { describe, expect, it } from 'vitest';

import { fakeScrollGeometry } from './chat';

describe('fakeScrollGeometry', () => {
  it('lays out every element until restored', () => {
    const restore = fakeScrollGeometry(2_000);
    const element = document.createElement('div');
    element.scrollTop = 5_000;
    expect([element.scrollHeight, element.clientHeight, element.scrollTop]).toEqual([
      2_000, 500, 1_500,
    ]);
    restore();
    expect(element.scrollHeight).toBe(0);
  });

  it('leaves a later geometry in place when an earlier one is restored late', () => {
    // As when a test times out and its `finally` runs during the next test.
    const late = fakeScrollGeometry(1_000);
    const current = fakeScrollGeometry(3_000);
    late();
    expect(document.createElement('div').scrollHeight).toBe(3_000);
    current();
    expect(document.createElement('div').scrollHeight).toBe(0);
  });
});
