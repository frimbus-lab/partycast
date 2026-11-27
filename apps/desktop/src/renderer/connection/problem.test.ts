import { fc, test } from '@fast-check/vitest';
import { arbitrary } from '@partycast/testing';
import { describe, expect, it } from 'vitest';

import { isConnectivityFailure, linkProblem, stopKind } from './problem';

describe('linkProblem', () => {
  it('names the problem a failed attempt shows', () => {
    expect(linkProblem({ reason: 'unreachable' }, true)).toBe('unreachable');
    expect(linkProblem({ reason: 'server_down' }, true)).toBe('server_down');
    expect(linkProblem({ reason: 'busy' }, true)).toBe('lost');
    expect(linkProblem(undefined, true)).toBe('lost');
  });

  test.prop([fc.option(arbitrary('ErrorCode'), { nil: undefined })])(
    'says offline whatever failed, when the system has no network',
    (reason) => {
      expect(linkProblem(reason ? { reason } : undefined, false)).toBe('offline');
    },
  );
});

describe('isConnectivityFailure', () => {
  it('is true only when the server could not be reached', () => {
    expect(isConnectivityFailure({ reason: 'unreachable' })).toBe(true);
    expect(isConnectivityFailure({ reason: 'server_down' })).toBe(true);
    expect(isConnectivityFailure({ reason: 'invalid_message' })).toBe(false);
    expect(isConnectivityFailure(undefined)).toBe(false);
  });
});

describe('stopKind', () => {
  it('sorts failures that stop the client', () => {
    expect(stopKind({ reason: 'unauthorized' })).toBe('session');
    expect(stopKind({ reason: 'not_a_member' })).toBe('session');
    expect(stopKind({ reason: 'incompatible', update: 'app' })).toBe('incompatible');
    expect(stopKind({ reason: 'too_many_connections' })).toBe('other');
  });
});
