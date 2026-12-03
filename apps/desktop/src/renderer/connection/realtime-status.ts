// What the realtime client reports about its connection, which failures it outlasts,
// and the timings it keeps.

import { API_V1, CLOSE } from '@partycast/protocol';

import type { Failure, FailureReason } from '../i18n/failures';
import type { LinkProblem } from './problem';

/** The server relays at most one typing frame every 3 seconds per connection. */
export const TYPING_INTERVAL_MS = 3_000;
/** 4003 closures, without a stable connection between them, before the client stops. */
export const MAX_PROTOCOL_CLOSES = 3;
/**
 * A connection that stays up this long after `ready` is stable: only then do the
 * backoff and the 4003 count start over, so a server that accepts and then drops
 * connections at once still meets growing delays.
 */
export const STABLE_AFTER_MS = 30_000;
/** An attempt that has not reached `ready` by then has failed. */
export const CONNECT_TIMEOUT_MS = 15_000;
/** Focus cuts a wait short only if the last attempt is at least this old. */
export const FOCUS_RETRY_AFTER_MS = 5_000;

export type RealtimeStatus =
  /** The first attempt, since `since` (milliseconds since the epoch). */
  | { readonly state: 'connecting'; readonly since: number }
  /**
   * Ready since `since`. `caughtUp` once every replayed event has arrived (the first
   * `pong`), so messages queued meanwhile may go out without duplicating one.
   */
  | { readonly state: 'connected'; readonly since: number; readonly caughtUp: boolean }
  /**
   * Without a connection since `since`. `retryAt` is when the next attempt starts;
   * absent while one is under way.
   */
  | {
      readonly state: 'reconnecting';
      readonly since: number;
      readonly attempt: number;
      readonly retryAt: number | undefined;
      readonly problem: LinkProblem;
    }
  | { readonly state: 'failed'; readonly failure: Failure }
  | { readonly state: 'stopped' };

/** What may have changed the network: see `RealtimeClient.wake`. */
export type Wake = 'online' | 'offline' | 'resume' | 'focus';

/** Failures that may pass by themselves, so the client keeps retrying. */
const TRANSIENT: ReadonlySet<FailureReason> = new Set<FailureReason>([
  'unreachable',
  'server_down',
  'not_partycast',
  'unexpected',
  'busy',
  'rate_limited',
  'internal',
]);

export const isTransient = (failure: Failure): boolean => TRANSIENT.has(failure.reason);

/** `wss://host/api/v1/realtime` for `https://host`, `ws://` for loopback `http`. */
export function realtimeUrl(origin: string): string {
  return `${origin.replace(/^http/, 'ws')}${API_V1}/realtime`;
}

/**
 * The failure a close code stops the client with, or `undefined` for one it reconnects
 * after: the member has too many connections, is no longer a member (chat.md §9), or
 * this device's key was revoked (`4009`, chat.md §11).
 */
export function closeFailure(code: number): Failure | undefined {
  switch (code) {
    case CLOSE.tooManyConnections:
      return { reason: 'too_many_connections' };
    case CLOSE.kicked:
      return { reason: 'kicked' };
    case CLOSE.banned:
      return { reason: 'banned' };
    case CLOSE.left:
      return { reason: 'left' };
    case CLOSE.deviceRevoked:
      return { reason: 'device_revoked' };
    default:
      return undefined;
  }
}
