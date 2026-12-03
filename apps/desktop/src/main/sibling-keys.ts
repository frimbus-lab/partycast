// Sibling messages with this device's sibling keys (identity §16), derived from the
// master seed for each call and erased after it. Main process only: callers get sealed
// bytes and checked payloads, never key material.

import {
  deriveSiblingBoxKey,
  deriveSiblingSigningSeed,
  hpkeOpen,
  hpkeSeal,
  openSiblingMessage,
  type SiblingPayload,
  sealSiblingMessage,
} from '@partycast/identity';

import { decodeBase64url } from './linking/relay';

/** What a recipient checks a message against, besides its own keys (identity §16). */
export interface SiblingChecks {
  /** The fingerprint of the server the message was read from. */
  readonly server: string;
  /** This device's id. */
  readonly deviceId: string;
  /** A sibling's signing key by device id; `undefined` for any device not accepted. */
  readonly directory: (deviceId: string) => string | undefined;
  readonly seen: (id: string) => boolean;
}

/** Signs `payload` and seals it to the sibling box key `recipient` for `server`. */
export function sealSibling(
  masterSeed: Uint8Array,
  message: { readonly recipient: string; readonly server: string; readonly payload: Uint8Array },
): string {
  const signing = deriveSiblingSigningSeed(masterSeed);
  try {
    return sealSiblingMessage(signing, message.recipient, message.server, message.payload);
  } finally {
    signing.fill(0);
  }
}

/** Opens `wire` and runs the five checks; throws the `SiblingError` of the first that fails. */
export function openSibling(
  masterSeed: Uint8Array,
  wire: string,
  checks: SiblingChecks,
): SiblingPayload {
  const boxKey = deriveSiblingBoxKey(masterSeed);
  try {
    const { server, deviceId, directory, seen } = checks;
    return openSiblingMessage({ boxKey, deviceId, server }, wire, directory, seen);
  } finally {
    boxKey.fill(0);
  }
}

/**
 * Seals `bytes` to this device's own sibling box key, so a secret kept in the profile,
 * such as a device invitation waiting to be redeemed, is useless without the seed.
 * `purpose` is bound into the HPKE `info`.
 */
export function sealToSelf(publicBoxKey: string, purpose: string, bytes: Uint8Array): string {
  return Buffer.from(hpkeSeal(publicBoxKey, info(purpose), new Uint8Array(), bytes)).toString(
    'base64url',
  );
}

/** Opens what `sealToSelf` sealed for `purpose`; `undefined` if it does not open. */
export function openFromSelf(
  masterSeed: Uint8Array,
  purpose: string,
  sealed: string,
): Uint8Array | undefined {
  const bytes = decodeBase64url(sealed);
  if (!bytes) {
    return undefined;
  }
  const boxKey = deriveSiblingBoxKey(masterSeed);
  try {
    return hpkeOpen(boxKey, info(purpose), new Uint8Array(), bytes);
  } finally {
    boxKey.fill(0);
  }
}

function info(purpose: string): Uint8Array {
  return new TextEncoder().encode(`partycast-desktop-self-v1\n${purpose}`);
}
