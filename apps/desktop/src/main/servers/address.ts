// A server's address as a person types it, for joining or recovering without an
// invitation link (joining.md §4, "Reaching a server by its address"): `host`,
// `host:port`, or the same with `https://`, or `http://` for a loopback host. Whatever
// is typed must name the origin alone: no path but `/`, no query, fragment or user
// information.

import { isFingerprint, isOrigin } from '@partycast/identity';

/** Longer input is refused unread; real addresses are far shorter. */
export const MAX_ADDRESS_LENGTH = 300;

const VISIBLE = /^[!-~ -￿]+$/u;

/** The origin `text` names, or `undefined` unless it is an origin and nothing else. */
export function parseAddress(text: string): string | undefined {
  const typed = text.trim();
  if (typed === '' || typed.length > MAX_ADDRESS_LENGTH || !VISIBLE.test(typed)) {
    return undefined;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  const url = URL.parse(withScheme);
  if (url?.username !== '' || url.password !== '') {
    return undefined;
  }
  const bare = url.pathname === '/' && url.search === '' && url.hash === '';
  const visiblyBare = !/[?#@]/.test(typed);
  return bare && visiblyBare && isOrigin(url.origin) ? url.origin : undefined;
}

/** A fingerprint as typed, trimmed: `undefined` for none, `null` if it is not one. */
export function parseFingerprint(text: string): string | undefined | null {
  const typed = text.trim();
  if (typed === '') {
    return undefined;
  }
  return isFingerprint(typed) ? typed : null;
}
