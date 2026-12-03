// The pairing's messages on the relay (identity §15.2 to §15.4): the handshake in the
// clear, run through `@partycast/identity`, then the encrypted channel. Each side reads
// exactly the message it expects next; anything else ends the pairing. Plaintexts are
// parsed here and never logged.

import { randomBytes } from 'node:crypto';

import {
  GuestPairing,
  type Handshake,
  HostPairing,
  type PairingChannel,
  type PairingContext,
  PairingError,
  type PairingKeyShare,
} from '@partycast/identity';

import { PairingEnded, type RelayClient } from './relay';

/** A handshake message is at most 1 KiB (identity §15.4). */
const MAX_HANDSHAKE = 1024;
/** `b64u` of 32 bytes. */
const KEY_TEXT = /^[A-Za-z0-9_-]{43}$/;
/** The version of the linking messages. */
export const LINKING_VERSION = 1;

export type Fields = Readonly<Record<string, unknown>>;

const encoder = new TextEncoder();

export function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The JSON object in `bytes`, or `undefined`. */
function parseObject(bytes: Uint8Array): Fields | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The next `data` frame's bytes, skipping `peer`, which only `onPeer` hears of. */
async function nextData(relay: RelayClient, onPeer: () => void): Promise<Uint8Array> {
  for (;;) {
    const event = await relay.next();
    if (event.kind === 'data') {
      return event.bytes;
    }
    onPeer();
  }
}

/** The next handshake message, which must be a `t` message with 32-byte `fields`. */
async function receiveClear(
  relay: RelayClient,
  expected: { t: string; fields: readonly string[]; onPeer: () => void },
): Promise<Fields> {
  const bytes = await nextData(relay, expected.onPeer);
  const message = bytes.length <= MAX_HANDSHAKE ? parseObject(bytes) : undefined;
  const valid =
    message?.t === expected.t &&
    expected.fields.every(
      (name) => typeof message[name] === 'string' && KEY_TEXT.test(message[name]),
    );
  if (!valid) {
    throw new PairingEnded('malformed');
  }
  return message;
}

function sendClear(relay: RelayClient, message: Fields): void {
  relay.send(encoder.encode(JSON.stringify(message)));
}

/** A fresh X25519 private key and nonce for one pairing. */
function freshSecret() {
  return { privateKey: new Uint8Array(randomBytes(32)), nonce: new Uint8Array(randomBytes(32)) };
}

/** `PairingError` from the handshake: the commitment broke, or a low-order key was sent. */
function tampered<T>(step: () => T): T {
  try {
    return step();
  } catch (error) {
    if (error instanceof PairingError) {
      throw new PairingEnded('tampered');
    }
    throw error;
  }
}

/** The host's handshake: takes the commitment, offers, checks the reveal. */
export async function hostHandshake(
  relay: RelayClient,
  context: PairingContext,
  onPeer: () => void,
): Promise<Handshake> {
  const { commit } = await receiveClear(relay, { t: 'commit', fields: ['commit'], onPeer });
  const host = new HostPairing(context, freshSecret(), commit as string);
  sendClear(relay, { t: 'offer', ...host.offer });
  const reveal = await receiveClear(relay, { t: 'reveal', fields: ['key', 'nonce'], onPeer });
  return tampered(() => host.reveal(reveal as unknown as PairingKeyShare));
}

/** The guest's handshake: commits, takes the offer, reveals. */
export async function guestHandshake(
  relay: RelayClient,
  context: PairingContext,
): Promise<Handshake> {
  const guest = new GuestPairing(context, freshSecret());
  sendClear(relay, { t: 'commit', commit: guest.commitment });
  const offer = await receiveClear(relay, {
    t: 'offer',
    fields: ['key', 'nonce'],
    onPeer: () => undefined,
  });
  const handshake = tampered(() => guest.accept(offer as unknown as PairingKeyShare));
  sendClear(relay, { t: 'reveal', ...guest.reveal });
  return handshake;
}

/** The confirmed channel: JSON messages of identity §15.4, sealed and opened in order. */
export class SecureChannel {
  constructor(
    private readonly relay: RelayClient,
    private readonly channel: PairingChannel,
  ) {}

  /** Seals and sends `message`; throws `PairingEnded` when it is too large or ended. */
  send(message: Fields): void {
    const plaintext = encoder.encode(JSON.stringify({ ...message, v: LINKING_VERSION }));
    let sealed: Uint8Array;
    try {
      sealed = this.channel.seal(plaintext);
    } catch (error) {
      throw this.ended(error, 'tooLarge');
    }
    this.relay.send(sealed);
  }

  /** The next message, a JSON object with `v` 1 and a string `t`. */
  async receive(): Promise<Fields & { readonly t: string }> {
    const bytes = await nextData(this.relay, () => undefined);
    let plaintext: Uint8Array;
    try {
      plaintext = this.channel.open(bytes);
    } catch (error) {
      throw this.ended(error, 'undecryptable');
    }
    const message = parseObject(plaintext);
    if (message?.v !== LINKING_VERSION || typeof message.t !== 'string') {
      throw this.ended(undefined, 'malformed');
    }
    return message as Fields & { readonly t: string };
  }

  /** Leaves the relay. */
  close(): void {
    this.relay.close();
  }

  private ended(error: unknown, reason: 'tooLarge' | 'undecryptable' | 'malformed'): Error {
    if (error !== undefined && !(error instanceof PairingError)) {
      return error instanceof Error ? error : new Error(String(error));
    }
    this.relay.close();
    return new PairingEnded(reason);
  }
}
