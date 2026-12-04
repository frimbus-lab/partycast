import { describe, expect, it } from 'vitest';

import { retryAfterSeconds } from './network';
import { serverFailure } from './sign-in';

describe('Retry-After', () => {
  it('reads whole seconds and nothing else', () => {
    expect(retryAfterSeconds(' 120 ')).toBe(120);
    expect(retryAfterSeconds('Wed, 21 Oct 2026 07:28:00 GMT')).toBeUndefined();
    expect(retryAfterSeconds('1.5')).toBeUndefined();
    expect(retryAfterSeconds(null)).toBeUndefined();
  });

  it('travels with the failure, so the person hears how long to wait', () => {
    const body = { error: 'busy', message: '' };
    expect(serverFailure({ status: 503, body, retryAfter: 2 })).toEqual({
      ok: false,
      reason: 'busy',
      retryAfter: 2,
    });
    expect(
      serverFailure({ status: 403, body: { error: 'password_incorrect', message: '' } }),
    ).toEqual({
      ok: false,
      reason: 'password_incorrect',
    });
  });
});
