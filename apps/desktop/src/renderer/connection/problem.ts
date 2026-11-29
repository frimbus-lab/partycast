// What is wrong with a connection, in the terms the person can act on: their own network,
// a server that cannot be reached, a server its proxy says is down, or a connection that
// dropped for no reason the client can name. Failures that stop the client are sorted the
// same way: a session to renew, versions that do not match, or anything else.

import type { ServerFailure } from '../../shared/servers';
import type { Failure } from '../i18n/failures';

export type LinkProblem = 'lost' | 'offline' | 'unreachable' | 'server_down';

/** The problem a failed attempt shows; `online` is the system's own view of the network. */
export function linkProblem(failure: Failure | undefined, online: boolean): LinkProblem {
  if (!online) {
    return 'offline';
  }
  const reason = failure?.reason;
  return reason === 'unreachable' || reason === 'server_down' ? reason : 'lost';
}

/** Whether a request failed because the server could not be reached, not because it said no. */
export function isConnectivityFailure(failure: ServerFailure | undefined): boolean {
  return failure?.reason === 'unreachable' || failure?.reason === 'server_down';
}

export type StopKind = 'session' | 'incompatible' | 'removed' | 'other';

/** The member was kicked, banned or left (chat.md §9): reconnecting cannot help. */
const REMOVED: ReadonlySet<string> = new Set(['kicked', 'banned', 'left']);

const SESSION_ENDED: ReadonlySet<string> = new Set([
  'unauthorized',
  'not_a_member',
  'authentication_failed',
]);

/** How a failure that stopped the client is presented. */
export function stopKind(failure: Failure): StopKind {
  if (failure.reason === 'incompatible') {
    return 'incompatible';
  }
  if (REMOVED.has(failure.reason)) {
    return 'removed';
  }
  return SESSION_ENDED.has(failure.reason) ? 'session' : 'other';
}
