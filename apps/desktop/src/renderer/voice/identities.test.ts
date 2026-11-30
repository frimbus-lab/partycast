import { describe, expect, it, vi } from 'vitest';

import { memberIds, onlyChanges } from './identities';

describe('participant identities', () => {
  it('are member ids when they are decimal ids', () => {
    expect(memberIds(['1', '20', 'x', '0', '01', '-3'])).toEqual(new Set([1, 20]));
  });

  it('are passed on only when they change, in any order', () => {
    const emit = vi.fn();
    const speakers = onlyChanges(emit);
    speakers(['2', '1']);
    speakers(['1', '2']);
    speakers([]);
    speakers([]);
    expect(emit.mock.calls).toEqual([[['2', '1']], [[]]]);
  });
});
