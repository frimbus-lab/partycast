import { describe, expect, it } from 'vitest';

import { isClientStatus, isShareAbandoned, testHooksAllowed } from './api-guards';

describe('the IPC guards', () => {
  it('accept exactly the values they name', () => {
    expect(testHooksAllowed(true)).toBe(true);
    expect(testHooksAllowed('true')).toBe(false);
    expect([
      isShareAbandoned('cancelled'),
      isShareAbandoned('timeout'),
      isShareAbandoned('x'),
    ]).toEqual([true, true, false]);
    expect([isClientStatus('online'), isClientStatus('idle'), isClientStatus('away')]).toEqual([
      true,
      true,
      false,
    ]);
  });
});
