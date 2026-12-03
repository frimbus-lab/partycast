import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import {
  GuestPairing,
  HostPairing,
  MAX_PAIRING_PLAINTEXT,
  type PairingContext,
  PairingError,
  pairingCommitment,
} from './pairing';
import { bytes, seed } from './test-support/arbitraries';

const context: PairingContext = { slot: '1T0R7K9M', relay: 'https://amigos.example.com' };
const secret = fc.record({ privateKey: seed, nonce: bytes(32) });
const message = fc.uint8Array({ maxLength: 64 });

function pair(host: { privateKey: Uint8Array; nonce: Uint8Array }, guest: typeof host) {
  const g = new GuestPairing(context, guest);
  const h = new HostPairing(context, host, g.commitment);
  return { guest: g.accept(h.offer), host: h.reveal(g.reveal), g, h };
}

describe('the pairing handshake (identity §15.2)', () => {
  test.prop([secret, secret])('gives both sides one transcript and comparison code', (a, g) => {
    const { host, guest } = pair(a, g);
    expect(host.transcript).toEqual(guest.transcript);
    expect(host.comparisonCode).toBe(guest.comparisonCode);
    expect(host.comparisonCode).toMatch(/^\d{3} \d{3}$/);
  });

  test.prop([secret, secret, bytes(32)])(
    'refuses a reveal that differs from the commitment',
    (a, g, nonce) => {
      fc.pre(!Buffer.from(nonce).equals(Buffer.from(g.nonce)));
      const guest = new GuestPairing(context, g);
      const host = new HostPairing(context, a, guest.commitment);
      const other = new GuestPairing(context, { ...g, nonce });
      expect(() => host.reveal(other.reveal)).toThrow(new PairingError('commitmentMismatch'));
      expect(pairingCommitment(guest.reveal)).toBe(guest.commitment);
    },
  );

  test.prop([secret])('refuses a low-order key', (g) => {
    const zero = {
      key: Buffer.alloc(32).toString('base64url'),
      nonce: Buffer.alloc(32).toString('base64url'),
    };
    expect(() => new GuestPairing(context, g).accept(zero)).toThrow(
      new PairingError('zeroSharedSecret'),
    );
  });

  it('refuses a nonce of the wrong length', () => {
    expect(
      () =>
        new GuestPairing(context, { privateKey: new Uint8Array(32), nonce: new Uint8Array(31) }),
    ).toThrow(new RangeError('A pairing nonce must be exactly 32 bytes'));
  });

  it('explains its errors', () => {
    const error = new PairingError('decrypt');
    expect([error.name, error.reason, error.message]).toEqual([
      'PairingError',
      'decrypt',
      'Pairing failed: decrypt',
    ]);
  });
});

describe('the pairing channel (identity §15.3)', () => {
  test.prop([secret, secret, message, message, message])(
    'carries messages each way once both sides confirmed',
    (a, g, first, reply, second) => {
      const { host, guest } = pair(a, g);
      const [h, gc] = [host.confirm(), guest.confirm()];
      expect(() => h.seal(reply)).toThrow(new PairingError('notConfirmed'));
      const sealedFirst = gc.seal(first);
      expect(sealedFirst).toHaveLength(first.length + 16);
      expect(h.open(sealedFirst)).toEqual(first);
      expect(gc.open(h.seal(reply))).toEqual(reply);
      expect(h.open(gc.seal(second))).toEqual(second);
    },
  );

  test.prop([secret, secret, message])(
    'never reuses a nonce: a replayed message fails and ends the channel',
    (a, g, m) => {
      const { host, guest } = pair(a, g);
      const [h, gc] = [host.confirm(), guest.confirm()];
      const sealed = gc.seal(m);
      expect(gc.seal(m)).not.toEqual(sealed);
      h.open(sealed);
      expect(() => h.open(sealed)).toThrow(new PairingError('decrypt'));
      expect(() => h.open(gc.seal(m))).toThrow(new PairingError('ended'));
      expect(() => h.seal(m)).toThrow(new PairingError('ended'));
    },
  );

  it('refuses a plaintext above 192 KiB', () => {
    const { guest } = pair(
      { privateKey: new Uint8Array(32).fill(1), nonce: new Uint8Array(32) },
      { privateKey: new Uint8Array(32).fill(2), nonce: new Uint8Array(32) },
    );
    const channel = guest.confirm();
    expect(channel.seal(new Uint8Array(MAX_PAIRING_PLAINTEXT))).toHaveLength(
      MAX_PAIRING_PLAINTEXT + 16,
    );
    expect(() => channel.seal(new Uint8Array(MAX_PAIRING_PLAINTEXT + 1))).toThrow(
      new PairingError('tooLarge'),
    );
  });
});
