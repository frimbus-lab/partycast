// Reaching a server to recover on from what the person typed (ADR 0033, "the address or
// an invitation link of any one server"): an invitation or recovery link carries a
// fingerprint, which is pinned as always; an address alone is reached as joining by
// address does (`servers/reach.ts`, joining.md §4), with its native question, its limit
// and its rule that a pinned origin keeps its pin.

import { parseRecoveryLink } from '@partycast/identity';

import type { Result } from '../../shared/servers';
import { parseInvitation } from '../servers/invitation';
import { success } from '../servers/result';
import type { Pin } from '../servers/sign-in';

export interface AddressPorts {
  /** The pin of the server at an address, once the person trusts it (`ServerService`). */
  readonly reach: (address: string) => Promise<Result<Pin>>;
}

/** A link or address to a confirmed pin: `invalid_address`, `cancelled`, or a reach failure. */
export type PinAddress = (text: string) => Promise<Result<Pin>>;

export function pinAddress(ports: AddressPorts): PinAddress {
  return async (text) => {
    const typed = text.trim();
    const linked = linkPin(typed);
    return linked ? success(linked) : ports.reach(typed);
  };
}

/** The pin an invitation or recovery link carries. */
function linkPin(text: string): Pin | undefined {
  const link = parseInvitation(text) ?? parseRecoveryLink(text);
  return link ? { origin: link.origin, fingerprint: link.fingerprint } : undefined;
}
