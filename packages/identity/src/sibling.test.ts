import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';

import { boxPublicKey } from './box-key';
import { deviceId } from './device';
import { base64url } from './encoding';
import { hpkeSeal } from './hpke';
import { publicKeyString, signingKeyFromSeed } from './keys';
import {
  openSiblingMessage,
  SiblingError,
  sealSiblingMessage,
  siblingInfo,
  signedSiblingJson,
} from './sibling';
import { fingerprintText, seed } from './test-support/arbitraries';

const SERVER = `pc1-${'b'.repeat(32)}`;
const encoder = new TextEncoder();

function setup(senderSeed: Uint8Array, boxKey: Uint8Array) {
  const senderKey = publicKeyString(signingKeyFromSeed(senderSeed));
  const from = deviceId(senderKey);
  const to = deviceId(publicKeyString(signingKeyFromSeed(boxKey)));
  const recipient = { boxKey, deviceId: to, server: SERVER };
  const directory = (id: string) => (id === from ? senderKey : undefined);
  return { from, to, recipient, directory };
}

const payloadOf = (fields: Record<string, unknown>) =>
  encoder.encode(
    JSON.stringify({
      v: 1,
      id: base64url(new Uint8Array(16)),
      sentAt: 1,
      type: 'serverLeft',
      body: {},
      ...fields,
    }),
  );

describe('sibling messages (identity §16)', () => {
  test.prop([seed, seed, fc.string()])(
    'open for their recipient with all four checks',
    (s, box, text) => {
      const { from, to, recipient, directory } = setup(s, box);
      const payload = payloadOf({ server: SERVER, from, to, body: { text } });
      const wire = sealSiblingMessage(s, boxPublicKey(box), SERVER, payload);
      expect(openSiblingMessage(recipient, wire, directory, () => false)).toEqual(
        JSON.parse(new TextDecoder().decode(payload)),
      );
      expect(() =>
        openSiblingMessage(
          recipient,
          wire,
          directory,
          (id) => id === base64url(new Uint8Array(16)),
        ),
      ).toThrow(new SiblingError('replayed'));
      expect(() =>
        openSiblingMessage(
          { ...recipient, server: fingerprintTextSample() },
          wire,
          directory,
          () => false,
        ),
      ).toThrow(new SiblingError('malformed'));
    },
  );

  test.prop([seed, seed, seed])(
    'refuse a signature by another key than the directory names',
    (s, box, other) => {
      fc.pre(!Buffer.from(s).equals(Buffer.from(other)));
      const { from, to, recipient } = setup(s, box);
      const payload = payloadOf({ server: SERVER, from, to });
      const wire = sealSiblingMessage(s, boxPublicKey(box), SERVER, payload);
      const wrongKey = publicKeyString(signingKeyFromSeed(other));
      expect(() =>
        openSiblingMessage(
          recipient,
          wire,
          () => wrongKey,
          () => false,
        ),
      ).toThrow(new SiblingError('badSignature'));
    },
  );

  it('drop what is not a version 1 payload', () => {
    const s = new Uint8Array(32).fill(3);
    const box = new Uint8Array(32).fill(4);
    const { from, to, recipient, directory } = setup(s, box);
    const seal = (payload: Uint8Array) =>
      base64url(
        hpkeSeal(
          boxPublicKey(box),
          siblingInfo(SERVER),
          new Uint8Array(),
          signedSiblingJson(s, payload),
        ),
      );
    const good = { server: SERVER, from, to };
    for (const payload of [
      payloadOf({ ...good, v: 2 }),
      payloadOf({ ...good, id: 'short' }),
      payloadOf({ ...good, sentAt: -1 }),
      payloadOf({ ...good, sentAt: 1.5 }),
      payloadOf({ ...good, type: 7 }),
      encoder.encode(
        JSON.stringify({ v: 1, id: base64url(new Uint8Array(16)), sentAt: 1, type: 't', ...good }),
      ),
      encoder.encode('not json'),
      encoder.encode('null'),
    ]) {
      expect(() => openSiblingMessage(recipient, seal(payload), directory, () => false)).toThrow(
        new SiblingError('malformed'),
      );
    }
    const sealedText = (text: string) =>
      base64url(
        hpkeSeal(boxPublicKey(box), siblingInfo(SERVER), new Uint8Array(), encoder.encode(text)),
      );
    for (const wire of [
      'not b64u!',
      `${seal(payloadOf(good))}A`,
      base64url(new Uint8Array(64 * 1024 + 1)),
      sealedText('{"payload":1,"signature":"x"}'),
      sealedText('{"payload":"x","signature":2}'),
      sealedText('{"payload":"%%","signature":"x"}'),
      sealedText('{"payload":"AA","signature":"x"}'),
    ]) {
      expect(() => openSiblingMessage(recipient, wire, directory, () => false)).toThrow(
        new SiblingError('malformed'),
      );
    }
  });

  it('accept a sealed size of exactly 64 KiB and sentAt 0, and nothing larger', () => {
    const s = new Uint8Array(32).fill(5);
    const box = new Uint8Array(32).fill(6);
    const { from, to, recipient, directory } = setup(s, box);
    const signed = new TextDecoder().decode(
      signedSiblingJson(s, payloadOf({ server: SERVER, from, to, sentAt: 0 })),
    );
    const sealedOf = (length: number) => {
      const padded = encoder.encode(signed.padEnd(length, ' '));
      return base64url(hpkeSeal(boxPublicKey(box), siblingInfo(SERVER), new Uint8Array(), padded));
    };
    const limit = 64 * 1024 - 32 - 16;
    expect(openSiblingMessage(recipient, sealedOf(limit), directory, () => false).sentAt).toBe(0);
    expect(() =>
      openSiblingMessage(recipient, sealedOf(limit + 1), directory, () => false),
    ).toThrow(new SiblingError('malformed'));
  });

  it('drop a payload that is not UTF-8 or a signature that is not a string', () => {
    const s = new Uint8Array(32).fill(7);
    const box = new Uint8Array(32).fill(8);
    const { from, to, recipient, directory } = setup(s, box);
    const seal = (plaintext: Uint8Array) =>
      base64url(hpkeSeal(boxPublicKey(box), siblingInfo(SERVER), new Uint8Array(), plaintext));
    const json = new TextDecoder().decode(payloadOf({ server: SERVER, from, to, type: 'X' }));
    const invalid = encoder.encode(json);
    invalid[invalid.indexOf(0x58)] = 0xff;
    const unsigned = JSON.parse(
      new TextDecoder().decode(signedSiblingJson(s, payloadOf({ server: SERVER, from, to }))),
    );
    for (const plaintext of [
      signedSiblingJson(s, invalid),
      encoder.encode(JSON.stringify({ ...unsigned, signature: 7 })),
    ]) {
      expect(() => openSiblingMessage(recipient, seal(plaintext), directory, () => false)).toThrow(
        new SiblingError('malformed'),
      );
    }
  });

  it('explain why they are dropped', () => {
    const error = new SiblingError('wrongServer');
    expect([error.name, error.reason, error.message]).toEqual([
      'SiblingError',
      'wrongServer',
      'Sibling message dropped: wrongServer',
    ]);
  });
});

function fingerprintTextSample(): string {
  return (
    fc.sample(
      fingerprintText.filter((f) => f !== SERVER),
      1,
    )[0] ?? `pc1-${'c'.repeat(32)}`
  );
}
