// A server's `Recovery` is untrusted: only a well-formed one decodes, and an action this
// client does not know reads as `unknown`. A server that does not answer is `unreachable`.

import { build } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import type { ServerNetwork } from '../servers/network';
import { approvePhrase, changePhrase, decodePhrase, getPhrase, postRecover } from './wire';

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

describe('a server that does not answer', () => {
  const offline = () => Promise.reject(new Error('offline'));
  const network: ServerNetwork = { get: offline, post: offline, delete: offline, send: offline };
  const on = { origin: 'https://amigos.example.com', token: 'token' };
  const unreachable = { ok: false, reason: 'unreachable' };

  it('is unreachable for every phrase request, and for recovering', async () => {
    expect(await getPhrase(network, on)).toEqual(unreachable);
    expect(await changePhrase(network, { ...on, commitment: null, proof: 'p' })).toEqual(
      unreachable,
    );
    expect(await approvePhrase(network, { ...on, proof: 'p' })).toEqual(unreachable);
    const request = build('RecoverRequest');
    expect(await postRecover(network, on.origin, request)).toEqual(unreachable);
  });
});
