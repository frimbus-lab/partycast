// HPKE (RFC 9180) base mode with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and
// ChaCha20-Poly1305, single-shot (identity §10). A sealed payload is `enc ‖ ct`.
//
// `sealWithEphemeral` takes the ephemeral private key and exists for the test vectors;
// index.ts does not export it, so production callers only seal with a fresh key.

import { createHmac, randomBytes } from 'node:crypto';

import { aeadOpen, aeadSeal } from './aead';
import { agree, boxPublicKey } from './box-key';
import { base64url, decodeBase64url } from './encoding';

export const HPKE_ENC_BYTES = 32;
const encoder = new TextEncoder();
const VERSION = encoder.encode('HPKE-v1');
const KEM_SUITE = Uint8Array.of(...encoder.encode('KEM'), 0x00, 0x20);
const SUITE = Uint8Array.of(...encoder.encode('HPKE'), 0x00, 0x20, 0x00, 0x01, 0x00, 0x03);

const concat = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const hmac = (key: Uint8Array, data: Uint8Array) =>
  new Uint8Array(createHmac('sha256', key).update(data).digest());

function labeledExtract(suite: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) {
  return hmac(salt, concat(VERSION, suite, encoder.encode(label), ikm));
}

/** LabeledExpand for at most 32 bytes, one HKDF-Expand block. */
function labeledExpand(
  suite: Uint8Array,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  length: number,
) {
  const labeled = concat(Uint8Array.of(0, length), VERSION, suite, encoder.encode(label), info);
  return hmac(prk, concat(labeled, Uint8Array.of(1))).subarray(0, length);
}

/** `DeriveKeyPair(ikm)` of DHKEM(X25519, HKDF-SHA256): the private key. */
export function deriveKeyPair(ikm: Uint8Array): Uint8Array {
  const prk = labeledExtract(KEM_SUITE, new Uint8Array(), 'dkp_prk', ikm);
  return labeledExpand(KEM_SUITE, prk, 'sk', new Uint8Array(), 32);
}

function sharedSecret(dh: Uint8Array, enc: Uint8Array, recipient: Uint8Array): Uint8Array {
  const prk = labeledExtract(KEM_SUITE, new Uint8Array(), 'eae_prk', dh);
  return labeledExpand(KEM_SUITE, prk, 'shared_secret', concat(enc, recipient), 32);
}

/** `KeySchedule` in base mode: the AEAD key and the nonce of the first message. */
function keySchedule(shared: Uint8Array, info: Uint8Array): [Uint8Array, Uint8Array] {
  const empty = new Uint8Array();
  const pskIdHash = labeledExtract(SUITE, empty, 'psk_id_hash', empty);
  const infoHash = labeledExtract(SUITE, empty, 'info_hash', info);
  const context = concat(Uint8Array.of(0), pskIdHash, infoHash);
  const secret = labeledExtract(SUITE, shared, 'secret', empty);
  return [
    labeledExpand(SUITE, secret, 'key', context, 32),
    labeledExpand(SUITE, secret, 'base_nonce', context, 12),
  ];
}

/** `SealBase` with the ephemeral private key `ephemeral`. */
export function sealWithEphemeral(
  ephemeral: Uint8Array,
  recipient: string,
  info: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Uint8Array {
  // `agree` refuses a malformed recipient key before it is decoded here.
  const dh = agree(ephemeral, recipient);
  const enc = decodeBase64url(boxPublicKey(ephemeral), 32) as Uint8Array;
  const shared = sharedSecret(dh, enc, decodeBase64url(recipient, 32) as Uint8Array);
  const [key, nonce] = keySchedule(shared, info);
  return concat(enc, aeadSeal(key, nonce, aad, plaintext));
}

/** `SealBase(pkR = recipient, info, aad, pt)` with a fresh ephemeral key. */
export function hpkeSeal(
  recipient: string,
  info: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
): Uint8Array {
  const ephemeral = deriveKeyPair(randomBytes(32));
  const sealed = sealWithEphemeral(ephemeral, recipient, info, aad, plaintext);
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  ephemeral.fill(0);
  return sealed;
}

/** `OpenBase` of `enc ‖ ct` with the recipient's private key, or `undefined`. */
export function hpkeOpen(
  recipient: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  sealed: Uint8Array,
): Uint8Array | undefined {
  const own = decodeBase64url(boxPublicKey(recipient), 32) as Uint8Array;
  // A shorter payload gives a short `enc`, which `agree` refuses below.
  const enc = sealed.subarray(0, HPKE_ENC_BYTES);
  let dh: Uint8Array;
  try {
    dh = agree(recipient, base64url(enc));
  } catch {
    return undefined;
  }
  const [key, nonce] = keySchedule(sharedSecret(dh, enc, own), info);
  return aeadOpen(key, nonce, aad, sealed.subarray(HPKE_ENC_BYTES));
}
