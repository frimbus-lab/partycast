import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { boxPublicKey } from './box-key';
import { deriveKeyPair, hpkeOpen, hpkeSeal, sealWithEphemeral } from './hpke';
import { bytes, seed } from './test-support/arbitraries';

interface Rfc9180 {
  info: string;
  ikmR: string;
  ikmE: string;
  skRm: string;
  skEm: string;
  pkRm: string;
  enc: string;
  aad: string;
  pt: string;
  ct: string;
}

const path = join(import.meta.dirname, '../../../docs/spec/test-vectors/hpke-rfc9180-a2.json');
const rfc: Rfc9180 = JSON.parse(readFileSync(path, 'utf8'));
const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));
const b64u = (text: string) => Buffer.from(text, 'hex').toString('base64url');

describe('HPKE against RFC 9180 A.2.1', () => {
  it('derives both key pairs', () => {
    expect(deriveKeyPair(hex(rfc.ikmR))).toEqual(hex(rfc.skRm));
    expect(deriveKeyPair(hex(rfc.ikmE))).toEqual(hex(rfc.skEm));
    expect(boxPublicKey(hex(rfc.skRm))).toBe(b64u(rfc.pkRm));
  });

  it('seals the first message with the fixed ephemeral key', () => {
    const sealed = sealWithEphemeral(
      hex(rfc.skEm),
      b64u(rfc.pkRm),
      hex(rfc.info),
      hex(rfc.aad),
      hex(rfc.pt),
    );
    expect(Buffer.from(sealed).toString('hex')).toBe(rfc.enc + rfc.ct);
  });

  it('opens it', () => {
    const sealed = hex(rfc.enc + rfc.ct);
    expect(hpkeOpen(hex(rfc.skRm), hex(rfc.info), hex(rfc.aad), sealed)).toEqual(hex(rfc.pt));
  });
});

describe('HPKE seal and open', () => {
  test.prop([seed, bytes(8), bytes(4), fc.uint8Array({ maxLength: 64 })])(
    'round-trip with a fresh ephemeral key, bound to info and aad',
    (recipient, info, aad, plaintext) => {
      const sealed = hpkeSeal(boxPublicKey(recipient), info, aad, plaintext);
      expect(sealed).toHaveLength(32 + plaintext.length + 16);
      expect(hpkeOpen(recipient, info, aad, sealed)).toEqual(plaintext);
      expect(hpkeOpen(recipient, info, Uint8Array.of(...aad, 0), sealed)).toBeUndefined();
      expect(hpkeOpen(recipient, Uint8Array.of(...info, 0), aad, sealed)).toBeUndefined();
    },
  );

  it('refuses what cannot open', () => {
    const recipient = new Uint8Array(32).fill(1);
    expect(
      hpkeOpen(recipient, new Uint8Array(), new Uint8Array(), new Uint8Array(31)),
    ).toBeUndefined();
    expect(
      hpkeOpen(recipient, new Uint8Array(), new Uint8Array(), new Uint8Array(48)),
    ).toBeUndefined();
    expect(() =>
      hpkeOpen(new Uint8Array(31), new Uint8Array(), new Uint8Array(), new Uint8Array(48)),
    ).toThrow(new RangeError('An X25519 private key must be exactly 32 bytes'));
    const zero = Buffer.alloc(32).toString('base64url');
    expect(() => hpkeSeal(zero, new Uint8Array(), new Uint8Array(), new Uint8Array())).toThrow(
      new RangeError('The X25519 shared secret is all zeros'),
    );
    expect(() =>
      sealWithEphemeral(recipient, 'short', new Uint8Array(), new Uint8Array(), new Uint8Array()),
    ).toThrow(new TypeError('An X25519 public key must be b64u of 32 bytes'));
  });
});
