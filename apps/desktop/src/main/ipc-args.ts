// Checks of the arguments the renderer sends over IPC, shared by the handlers. The
// renderer is untrusted (ADR 0008): each handler gets `unknown` and checks it with these
// before anything reads it.

import { isOrigin } from '@partycast/identity';

/**
 * No origin comes near this (`isOrigin` allows a host 253 characters); a longer argument
 * is refused unread.
 */
export const MAX_ORIGIN_LENGTH = 2048;

/** Text of at most `maxLength` characters. */
export function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength;
}

/** A canonical server origin (identity spec §2), of a bounded length. */
export function isOriginText(value: unknown): value is string {
  return isText(value, MAX_ORIGIN_LENGTH) && isOrigin(value);
}
