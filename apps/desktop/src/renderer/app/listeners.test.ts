import { describe, expect, it, vi } from 'vitest';

import { Listeners } from './listeners';

describe('listeners', () => {
  it('call each listener with the arguments until it is removed', () => {
    const listeners = new Listeners<[number]>();
    const first = vi.fn();
    const second = vi.fn();
    const stop = listeners.add(first);
    listeners.add(second);
    listeners.emit(1);
    stop();
    listeners.emit(2);
    expect(first.mock.calls).toEqual([[1]]);
    expect(second.mock.calls).toEqual([[1], [2]]);
  });
});
