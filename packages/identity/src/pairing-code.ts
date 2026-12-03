// Pairing slots, short codes and app links (identity §15.1).

import { crockford, decodeCrockford } from './crockford';
import { isFingerprint } from './keys';
import { appLinkOrigin } from './origin';

const SLOT_BYTES = 5;
const APP_LINK_PREFIX = 'partycast://';

/** The slot for 5 random bytes: `c32`, 8 uppercase characters. */
export function pairingSlot(bytes: Uint8Array): string {
  if (bytes.length !== SLOT_BYTES) {
    throw new RangeError('A pairing slot is made from exactly 5 bytes');
  }
  return crockford(bytes);
}

/** The canonical slot for typed text (any case, `I`/`L`/`O`, `-` and spaces), or `undefined`. */
export function parsePairingSlot(text: string): string | undefined {
  const bytes = decodeCrockford(text, SLOT_BYTES);
  return bytes && crockford(bytes);
}

/** Where a guest joins a pairing. */
export interface PairingInvite {
  /** The relay's canonical origin. */
  readonly relay: string;
  /** The canonical slot. */
  readonly slot: string;
  /** The relay's fingerprint, known only from an app link. */
  readonly fingerprint?: string;
}

/** The `host[:port]` of `relay`, or `undefined` when no short code or app link can name it. */
function authorityOf(relay: string): string | undefined {
  const authority = relay.slice(relay.indexOf('://') + 3);
  return appLinkOrigin(authority) === relay ? authority : undefined;
}

/** `XXXX-XXXX@host[:port]`, or `undefined` for an `https` origin on a loopback host. */
export function formatShortCode({ relay, slot }: PairingInvite): string | undefined {
  const authority = authorityOf(relay);
  return authority && `${slot.slice(0, 4)}-${slot.slice(4)}@${authority}`;
}

/** `partycast://host[:port]/link/<slot>#<fingerprint>`, or `undefined` as above. */
export function formatPairingLink(invite: PairingInvite, fingerprint: string): string | undefined {
  const authority = authorityOf(invite.relay);
  return authority && `${APP_LINK_PREFIX}${authority}/link/${invite.slot}#${fingerprint}`;
}

/**
 * The invite in a short code, whose slot is read leniently and whose host may be in any
 * ASCII case, or in an app link, which must be exactly canonical. `undefined` otherwise.
 */
export function parsePairingInvite(text: string): PairingInvite | undefined {
  const link = /^partycast:\/\/([^/]*)\/link\/([^#]*)#(.*)/s.exec(text);
  if (link) {
    const [, authority, slot, fingerprint] = link as unknown as [string, string, string, string];
    const relay = appLinkOrigin(authority);
    const canonical = parsePairingSlot(slot) === slot;
    return relay && canonical && isFingerprint(fingerprint)
      ? { relay, slot, fingerprint }
      : undefined;
  }
  const code = /([^@]*)@(.*)/s.exec(text);
  if (!code) {
    return undefined;
  }
  const [, typedSlot, authority] = code as unknown as [string, string, string];
  const relay = appLinkOrigin(authority.replace(/[A-Z]/g, (letter) => letter.toLowerCase()));
  const slot = parsePairingSlot(typedSlot);
  return relay && slot ? { relay, slot } : undefined;
}
