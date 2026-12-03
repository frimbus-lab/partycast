import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import { base64url } from './encoding';
import { publicKeyString, signingKeyFromSeed } from './keys';
import {
  formatProof,
  parseProof,
  type StepUp,
  signStepUp,
  stepUpMessage,
  stepUpSubject,
  verifyStepUp,
} from './step-up';
import { authContext, bytes, nonce, seed } from './test-support/arbitraries';

const keyId = fc.maxSafeNat();
const commitment = bytes(32).map(base64url);
const label = fc.string().filter((text) => !text.includes('\n'));
const stepUp: fc.Arbitrary<StepUp> = fc.oneof(
  fc.constant({ action: 'deviceInvitation' as const }),
  fc.record({ action: fc.constant('revokeDevice' as const), keyId }),
  fc.record({ action: fc.constant('renameDevice' as const), keyId, label }),
  fc.record({ action: fc.constant('recovery' as const), commitment: fc.option(commitment) }),
  fc.record({ action: fc.constant('approveRecovery' as const), commitment }),
);
const signature = bytes(64).map(base64url);
const decode = (message: Uint8Array) => new TextDecoder().decode(message);

describe('step-up messages (identity §12)', () => {
  test.prop([authContext, stepUp])('end with the action and its subject', (context, s) => {
    const lines = decode(stepUpMessage(context, s)).split('\n');
    expect(lines.slice(0, 2)).toEqual(['partycast-step-up-v1', context.origin]);
    expect(lines.slice(6).join('\n')).toBe(`${s.action}\n${stepUpSubject(s)}`);
  });

  test.prop([keyId, label])('give a rename its key id and label', (id, text) => {
    expect(stepUpSubject({ action: 'renameDevice', keyId: id, label: text })).toBe(
      `${id}\n${text}`,
    );
    expect(stepUpSubject({ action: 'revokeDevice', keyId: id })).toBe(String(id));
  });

  test.prop([commitment])('name a commitment, or `-` to remove the phrase', (c) => {
    expect(stepUpSubject({ action: 'recovery', commitment: c })).toBe(c);
    expect(stepUpSubject({ action: 'approveRecovery', commitment: c })).toBe(c);
    expect(stepUpSubject({ action: 'recovery', commitment: null })).toBe('-');
    expect(stepUpSubject({ action: 'deviceInvitation' })).toBe('');
  });

  test.prop([fc.string(), fc.string(), keyId])('refuse a label with a line feed', (a, b, id) => {
    const rename: StepUp = { action: 'renameDevice', keyId: id, label: `${a}\n${b}` };
    expect(() => stepUpSubject(rename)).toThrow(
      new TypeError('A device label must not contain a line feed'),
    );
  });

  test.prop([
    fc.oneof(
      fc.double().filter((n) => !Number.isSafeInteger(n) || n < 0),
      fc.constant(-1),
    ),
  ])('refuse a key id that is not an integer from 0 to 2^53 - 1', (id) => {
    expect(() => stepUpSubject({ action: 'revokeDevice', keyId: id })).toThrow(
      new TypeError('A key id must be an integer from 0 to 2^53 - 1'),
    );
    expect(() => stepUpSubject({ action: 'renameDevice', keyId: id, label: '' })).toThrow(
      TypeError,
    );
  });

  it('refuses a malformed commitment', () => {
    for (const s of [
      { action: 'recovery', commitment: 'short' },
      { action: 'approveRecovery', commitment: '-' },
    ] as const) {
      expect(() => stepUpSubject(s)).toThrow(
        new TypeError('A recovery commitment must be b64u of 32 bytes'),
      );
    }
  });
});

describe('step-up signatures', () => {
  test.prop([seed, authContext, stepUp, stepUp])(
    'verify only for their own step-up',
    (s, context, a, b) => {
      const key = signingKeyFromSeed(s);
      const signed = signStepUp(key, context, a);
      expect(verifyStepUp(publicKeyString(key), context, a, signed)).toBe(true);
      const same = decode(stepUpMessage(context, a)) === decode(stepUpMessage(context, b));
      expect(verifyStepUp(publicKeyString(key), context, b, signed)).toBe(same);
    },
  );

  it('are false for a malformed step-up', () => {
    const key = publicKeyString(signingKeyFromSeed(new Uint8Array(32)));
    const context = {
      origin: 'https://a.example',
      server: `pc1-${'a'.repeat(32)}`,
      serverNonce: 'x',
      clientNonce: 'x',
      issuedAt: 0,
    };
    expect(verifyStepUp(key, context, { action: 'deviceInvitation' }, 'A'.repeat(86))).toBe(false);
  });
});

describe('PartyCast-Proof values', () => {
  test.prop([nonce, signature])('round-trip a nonce and a signature', (serverNonce, sig) => {
    const value = formatProof({ serverNonce, signature: sig });
    expect(value).toBe(`${serverNonce} ${sig}`);
    expect(parseProof(value)).toEqual({ serverNonce, signature: sig });
  });

  test.prop([nonce, signature, fc.constantFrom(' ', '  ', '\t', '=')])(
    'refuse anything but one space between them',
    (serverNonce, sig, extra) => {
      expect(parseProof(`${serverNonce}${extra} ${sig}`)).toBeUndefined();
      expect(parseProof(`${serverNonce} ${sig} `)).toBeUndefined();
      expect(parseProof(`${serverNonce} ${sig} ${sig}`)).toBeUndefined();
      expect(parseProof(serverNonce)).toBeUndefined();
      expect(() => formatProof({ serverNonce: `${serverNonce}${extra}x`, signature: sig })).toThrow(
        TypeError,
      );
      expect(() => formatProof({ serverNonce, signature: `${sig}x` })).toThrow(
        new TypeError('A proof needs a nonce and a signature'),
      );
    },
  );
});
