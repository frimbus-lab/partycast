import { describe, expect, it, vi } from 'vitest';

import { PendingWork } from './pending-work';

describe('PendingWork', () => {
  it('is held while any hold is, and each hold releases once', () => {
    const work = new PendingWork();
    const listener = vi.fn();
    work.subscribe(listener);
    expect(work.held()).toBe(false);
    const first = work.hold();
    const second = work.hold();
    first();
    first();
    expect(work.held()).toBe(true);
    second();
    expect(work.held()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);
  });
});
