// The pairing handshake and its encrypted channel (identity §15.2, §15.3).
//
// Each step returns the next object, so a caller cannot skip one: a `Handshake` exists only
// after the commitment checked out, and a `PairingChannel` only after the person confirmed
// the comparison code. Private keys stay in private fields and are erased when replaced.

import { createHash, hkdfSync } from 'node:crypto';

import { aeadOpen, aeadSeal } from './aead';
import { lines } from './auth';
import { agree, boxPublicKey } from './box-key';
import { base64url } from './encoding';

/** The largest plaintext of one encrypted pairing message: 192 KiB. */
export const MAX_PAIRING_PLAINTEXT = 192 * 1024;

export type PairingErrorReason =
  | 'commitmentMismatch'
  | 'zeroSharedSecret'
  | 'notConfirmed'
  | 'tooLarge'
  | 'decrypt'
  | 'ended';

/** Every way a pairing ends early. Each ends the pairing on both sides. */
export class PairingError extends Error {
  constructor(readonly reason: PairingErrorReason) {
    super(`Pairing failed: ${reason}`);
    this.name = 'PairingError';
  }
}

/** One side's fresh X25519 private key and 32-byte nonce, both from a secure random source. */
export interface PairingSecret {
  readonly privateKey: Uint8Array;
  readonly nonce: Uint8Array;
}

/** The slot and relay origin the transcript binds. */
export interface PairingContext {
  readonly slot: string;
  readonly relay: string;
}

/** What each side sends in the clear: its X25519 public key and nonce, both `b64u`. */
export interface PairingKeyShare {
  readonly key: string;
  readonly nonce: string;
}

const sha256 = (data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest());

/** `b64u(SHA-256(msg("partycast-pair-commit-v1", b64u(G_pub), b64u(nG))))`. */
export function pairingCommitment({ key, nonce }: PairingKeyShare): string {
  return base64url(sha256(lines(['partycast-pair-commit-v1', key, nonce])));
}

function share({ privateKey, nonce }: PairingSecret): PairingKeyShare {
  if (nonce.length !== 32) {
    throw new RangeError('A pairing nonce must be exactly 32 bytes');
  }
  return { key: boxPublicKey(privateKey), nonce: base64url(nonce) };
}

/** The host's side, from the guest's commitment to its reveal. */
export class HostPairing {
  readonly offer: PairingKeyShare;
  readonly #context: PairingContext;
  readonly #secret: PairingSecret;
  readonly #commitment: string;

  /** Starts once the guest's commitment arrived; the host then sends `offer`. */
  constructor(context: PairingContext, secret: PairingSecret, commitment: string) {
    this.offer = share(secret);
    this.#context = context;
    this.#secret = secret;
    this.#commitment = commitment;
  }

  /** Takes the guest's reveal; throws `PairingError` on a mismatch or a low-order key. */
  reveal(guest: PairingKeyShare): Handshake {
    if (pairingCommitment(guest) !== this.#commitment) {
      throw new PairingError('commitmentMismatch');
    }
    return derive(true, this.#context, this.#secret, guest, [this.offer, guest]);
  }
}

/** The guest's side, from its commitment to the host's offer. */
export class GuestPairing {
  readonly reveal: PairingKeyShare;
  readonly commitment: string;
  readonly #context: PairingContext;
  readonly #secret: PairingSecret;

  /** The guest sends `commitment` first, then `reveal` once the offer arrived. */
  constructor(context: PairingContext, secret: PairingSecret) {
    this.reveal = share(secret);
    this.commitment = pairingCommitment(this.reveal);
    this.#context = context;
    this.#secret = secret;
  }

  /** Takes the host's offer; throws `PairingError` for a low-order key. */
  accept(host: PairingKeyShare): Handshake {
    return derive(false, this.#context, this.#secret, host, [host, this.reveal]);
  }
}

function derive(
  isHost: boolean,
  context: PairingContext,
  secret: PairingSecret,
  peer: PairingKeyShare,
  [host, guest]: [PairingKeyShare, PairingKeyShare],
): Handshake {
  let shared: Uint8Array;
  try {
    shared = agree(secret.privateKey, peer.key);
  } catch {
    throw new PairingError('zeroSharedSecret');
  }
  const fields = [context.slot, context.relay, host.key, guest.key, host.nonce, guest.nonce];
  const transcript = sha256(lines(['partycast-pair-v1', ...fields]));
  const okm = new Uint8Array(hkdfSync('sha256', shared, transcript, 'partycast-pair-keys-v1', 68));
  // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
  shared.fill(0);
  return new Handshake(isHost, transcript, okm);
}

/** Both sides' agreed keys, before the person confirms the comparison code. */
export class Handshake {
  readonly transcript: Uint8Array;
  /** The six digits both screens show, `uint32_be(okm[64..68]) mod 1000000`, as "048 213". */
  readonly comparisonCode: string;
  readonly #host: boolean;
  readonly #okm: Uint8Array;

  constructor(host: boolean, transcript: Uint8Array, okm: Uint8Array) {
    this.#host = host;
    this.transcript = transcript;
    this.#okm = okm;
    const digits = String(Buffer.from(okm).readUInt32BE(64) % 1_000_000).padStart(6, '0');
    this.comparisonCode = `${digits.slice(0, 3)} ${digits.slice(3)}`;
  }

  /** The person confirmed that both screens show the same digits. */
  confirm(): PairingChannel {
    const hostToGuest = this.#okm.slice(0, 32);
    const guestToHost = this.#okm.slice(32, 64);
    // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
    this.#okm.fill(0);
    const host = this.#host;
    return new PairingChannel(
      host,
      this.transcript,
      host ? hostToGuest : guestToHost,
      host ? guestToHost : hostToGuest,
    );
  }
}

/** `0x00000000 ‖ uint64_be(counter)`. */
function nonceFor(counter: number): Uint8Array {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(BigInt(counter), 4);
  return nonce;
}

/**
 * A confirmed pairing's encrypted channel, with a counter per direction. The host cannot send
 * until it has opened the guest's first message, which the guest sends once its person
 * confirms. Any failure to open ends the channel.
 */
export class PairingChannel {
  readonly #transcript: Uint8Array;
  readonly #sendKey: Uint8Array;
  readonly #receiveKey: Uint8Array;
  #sent = 0;
  #received = 0;
  #peerConfirmed: boolean;
  #ended = false;

  constructor(host: boolean, transcript: Uint8Array, sendKey: Uint8Array, receiveKey: Uint8Array) {
    this.#transcript = transcript;
    this.#sendKey = sendKey;
    this.#receiveKey = receiveKey;
    this.#peerConfirmed = !host;
  }

  /** Encrypts the next message; throws `PairingError`. */
  seal(plaintext: Uint8Array): Uint8Array {
    if (this.#ended) {
      throw new PairingError('ended');
    }
    if (!this.#peerConfirmed) {
      throw new PairingError('notConfirmed');
    }
    if (plaintext.length > MAX_PAIRING_PLAINTEXT) {
      throw new PairingError('tooLarge');
    }
    const nonce = nonceFor(this.#sent);
    this.#sent += 1;
    return aeadSeal(this.#sendKey, nonce, this.#transcript, plaintext);
  }

  /** Decrypts the next message; throws `PairingError`, and a failure ends the channel. */
  open(ciphertext: Uint8Array): Uint8Array {
    if (this.#ended) {
      throw new PairingError('ended');
    }
    const plaintext = aeadOpen(
      this.#receiveKey,
      nonceFor(this.#received),
      this.#transcript,
      ciphertext,
    );
    this.#received += 1;
    if (!plaintext || plaintext.length > MAX_PAIRING_PLAINTEXT) {
      this.#ended = true;
      // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
      this.#sendKey.fill(0);
      // Stryker disable next-line CallExpression: erasing a secret no caller can see is unobservable
      this.#receiveKey.fill(0);
      throw new PairingError('decrypt');
    }
    this.#peerConfirmed = true;
    return plaintext;
  }
}
