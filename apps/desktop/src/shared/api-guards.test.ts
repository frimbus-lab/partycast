import { describe, expect, it } from 'vitest';

import { isClientStatus } from './api-guards';

// `testHooksAllowed` is tested in main/test-hooks.test.ts, `isShareAbandoned` in
// share-progress.test.ts.
describe('the IPC guards', () => {
  it('take only the statuses a client reports', () => {
    expect([isClientStatus('online'), isClientStatus('idle'), isClientStatus('away')]).toEqual([
      true,
      true,
      false,
    ]);
  });
});
