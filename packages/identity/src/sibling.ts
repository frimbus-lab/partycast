// Sibling messages (identity §16): signed by the sender's sibling signing key and sealed
// with HPKE to the recipient's sibling box key.

import { sign } from 'node:crypto';

import { lines, verifySignature } from './auth';
import { base64url, decodeBase64url, decodeBase64urlAny, isRecord, parseJson } from './encoding';
import { hpkeOpen, hpkeSeal } from './hpke';
import { signingKeyFromSeed } from './keys';

/** The largest sealed sibling message, decoded: 64 KiB. */
export const MAX_SIBLING_SEALED = 64 * 1024;

/** A sibling message's payload. */
export interface SiblingPayload {
  readonly v: 1;
  /** `b64u` of 16 random bytes, unique per message. */
  readonly id: string;
  /** The fingerprint of the server the message is posted on. */
  readonly server: string;
  readonly from: string;
  readonly to: string;
  /** Unix seconds. */
  readonly sentAt: number;
  readonly type: string;
  readonly body: unknown;
}

/** `msg("partycast-sibling-v1", fp)`, the HPKE `info`. */
export function siblingInfo(server: string): Uint8Array {
  return lines(['partycast-sibling-v1', server]);
}

/** The plaintext HPKE seals: the compact JSON `{"payload", "signature"}`. */
export function signedSiblingJson(senderSeed: Uint8Array, payload: Uint8Array): Uint8Array {
  const encoded = base64url(payload);
  const message = lines(['partycast-sibling-v1', encoded]);
  const signature = base64url(sign(null, message, signingKeyFromSeed(senderSeed)));
  return new TextEncoder().encode(JSON.stringify({ payload: encoded, signature }));
}

/**
 * Signs `payload` (UTF-8 JSON) with the sibling signing key whose seed is `senderSeed`, and
 * seals it to `recipient`, a sibling box key, for the server `server`: `b64u(enc ‖ ct)`.
 */
export function sealSiblingMessage(
  senderSeed: Uint8Array,
  recipient: string,
  server: string,
  payload: Uint8Array,
): string {
  const signed = signedSiblingJson(senderSeed, payload);
  return base64url(hpkeSeal(recipient, siblingInfo(server), new Uint8Array(), signed));
}

export type SiblingErrorReason =
  | 'malformed'
  | 'unknownSender'
  | 'badSignature'
  | 'wrongServer'
  | 'wrongRecipient'
  | 'replayed';

/** Why a recipient drops a sibling message, silently. */
export class SiblingError extends Error {
  constructor(readonly reason: SiblingErrorReason) {
    super(`Sibling message dropped: ${reason}`);
    this.name = 'SiblingError';
  }
}

/** What a recipient checks a sibling message against. */
export interface SiblingRecipient {
  /** This device's sibling box private key. */
  readonly boxKey: Uint8Array;
  readonly deviceId: string;
  /** The fingerprint of the server the message was read from. */
  readonly server: string;
}

interface Unsealed {
  readonly payload: SiblingPayload;
  readonly encoded: string;
  readonly signature: string;
}

const parse = parseJson;

/** The signed wrapper inside a sealed message, or `undefined`. */
function signedOf({ boxKey, server }: SiblingRecipient, wire: string) {
  const sealed = decodeBase64urlAny(wire);
  const small = sealed && sealed.length <= MAX_SIBLING_SEALED;
  const plaintext = small
    ? hpkeOpen(boxKey, siblingInfo(server), new Uint8Array(), sealed)
    : undefined;
  const signed = plaintext && parse(plaintext);
  const strings = isRecord(signed) && typeof signed.payload === 'string';
  return strings && typeof signed.signature === 'string'
    ? { payload: signed.payload as string, signature: signed.signature }
    : undefined;
}

/** True for a payload of the shape of identity §16. */
function isPayload(payload: unknown): payload is SiblingPayload {
  const fields =
    isRecord(payload) &&
    ['id', 'server', 'from', 'to', 'type'].every((k) => typeof payload[k] === 'string');
  const sentAt = fields && Number.isSafeInteger(payload.sentAt) && (payload.sentAt as number) >= 0;
  return (
    sentAt &&
    'body' in payload &&
    payload.v === 1 &&
    decodeBase64url(payload.id as string, 16) !== undefined
  );
}

function unseal(recipient: SiblingRecipient, wire: string): Unsealed {
  const signed = signedOf(recipient, wire);
  const bytes = signed && decodeBase64urlAny(signed.payload);
  const payload = bytes && parse(bytes);
  if (!signed || !isPayload(payload)) {
    throw new SiblingError('malformed');
  }
  return { payload, encoded: signed.payload, signature: signed.signature };
}

/**
 * Opens `wire` and runs the recipient's checks, in this order: the sender is in the
 * directory (`directory` maps a device id to its sibling signing key) and signed it, the
 * server is this one, `to` is this device, and `seen` does not know the id. Throws the
 * `SiblingError` of the first check that fails.
 */
export function openSiblingMessage(
  recipient: SiblingRecipient,
  wire: string,
  directory: (deviceId: string) => string | undefined,
  seen: (id: string) => boolean,
): SiblingPayload {
  const { payload, encoded, signature } = unseal(recipient, wire);
  const sender = directory(payload.from);
  if (sender === undefined) {
    throw new SiblingError('unknownSender');
  }
  const message = () => lines(['partycast-sibling-v1', encoded]);
  if (!verifySignature(sender, message, signature)) {
    throw new SiblingError('badSignature');
  }
  if (payload.server !== recipient.server) {
    throw new SiblingError('wrongServer');
  }
  if (payload.to !== recipient.deviceId) {
    throw new SiblingError('wrongRecipient');
  }
  if (seen(payload.id)) {
    throw new SiblingError('replayed');
  }
  return payload;
}
