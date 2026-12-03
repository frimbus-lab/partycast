// A server's `Recovery` is untrusted: only a well-formed one decodes, and an action this
// client does not know reads as `unknown`.

import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { decodePhrase } from './wire';

describe('decodePhrase', () => {
  it('reads a phrase in effect, none, and a pending change', () => {
    const pending = build('PendingRecovery', { action: 'set' });
    expect(decodePhrase(build('Recovery', { set: true, pending: undefined }))).toEqual({
      set: true,
    });
    expect(decodePhrase({ set: false, pending })).toEqual({ set: false, pending });
    expect(
      decodePhrase({ set: false, pending: { ...pending, action: 'later' } })?.pending?.action,
    ).toBe('unknown');
  });

  it('refuses anything else', () => {
    const pending = build('PendingRecovery');
    for (const body of [
      undefined,
      null,
      [],
      { set: 'yes' },
      { set: true, pending: { ...pending, effectiveAt: -1 } },
      { set: true, pending: 'soon' },
    ]) {
      expect(decodePhrase(body)).toBeUndefined();
    }
  });
});
