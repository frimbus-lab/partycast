// identity-devices-v1.json: every value recomputed from the inputs the file states, and
// every rejected input rejected, exactly as the Rust reference implementation does.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  type AuthContext,
  boxPublicKey,
  checkPhrase,
  decodePhrase,
  deriveMemberSeed,
  deriveRecoveryBoxKey,
  deriveRecoverySeed,
  deriveSiblingBoxKey,
  deriveSiblingSigningSeed,
  deviceId,
  encodePhrase,
  enrollmentCode,
  enrollmentCodeHash,
  formatProof,
  formatRecoveryAppLink,
  formatRecoveryLink,
  isDeviceId,
  PhraseError,
  parseEnrollmentCode,
  parseProof,
  parseRecoveryLink,
  publicKeyString,
  recoverMessage,
  recoveryCommitment,
  recoveryPublicKeys,
  type StepUp,
  signingKeyFromSeed,
  signMemberAuth,
  signRecover,
  signStepUp,
  stepUpMessage,
  stepUpSubject,
  verifyMemberAuth,
  verifyRecover,
  verifyStepUp,
} from './index';
import type { Vectors } from './test-support/devices-vectors';

const path = join(import.meta.dirname, '../../../docs/spec/test-vectors/identity-devices-v1.json');
const v: Vectors = JSON.parse(readFileSync(path, 'utf8'));
const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));
const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const context: AuthContext = {
  origin: v.stepUp.origin,
  server: v.stepUp.fingerprint,
  serverNonce: v.stepUp.serverNonce,
  clientNonce: v.stepUp.clientNonce,
  issuedAt: v.stepUp.issuedAt,
};

/** The step-up a vector case describes, rebuilt from its action and subject. */
function stepUpOf({ action, subject }: { action: string; subject: string }): StepUp {
  const [id = '', label = ''] = subject.split('\n');
  switch (action) {
    case 'deviceInvitation':
      return { action };
    case 'revokeDevice':
      return { action, keyId: Number(id) };
    case 'renameDevice':
      return { action, keyId: Number(id), label };
    case 'recovery':
      return { action, commitment: subject === '-' ? null : subject };
    default:
      return { action: 'approveRecovery', commitment: subject };
  }
}

describe('identity-devices-v1.json', () => {
  it('derives the sibling keys and the device id', () => {
    const { device } = v;
    const sign = deriveSiblingSigningSeed(hex(device.masterSeedHex));
    const box = deriveSiblingBoxKey(hex(device.masterSeedHex));
    expect(toHex(sign)).toBe(device.siblingSignSeedHex);
    expect(toHex(box)).toBe(device.siblingBoxPrivateHex);
    expect(publicKeyString(signingKeyFromSeed(sign))).toBe(device.siblingSignKey);
    expect(boxPublicKey(box)).toBe(device.siblingBoxPublic);
    expect(deviceId(device.siblingSignKey)).toBe(device.deviceId);
    expect(isDeviceId(device.deviceId)).toBe(true);
  });

  it('builds and signs every step-up message', () => {
    const memberKey = signingKeyFromSeed(
      deriveMemberSeed(hex(v.device.masterSeedHex), context.server),
    );
    expect(publicKeyString(memberKey)).toBe(v.stepUp.memberKey);
    for (const testCase of v.stepUp.cases) {
      const stepUp = stepUpOf(testCase);
      expect(stepUp.action).toBe(testCase.action);
      expect(stepUpSubject(stepUp)).toBe(testCase.subject);
      expect(utf8(stepUpMessage(context, stepUp))).toBe(testCase.message);
      expect(signStepUp(memberKey, context, stepUp)).toBe(testCase.signature);
      expect(verifyStepUp(v.stepUp.memberKey, context, stepUp, testCase.signature)).toBe(true);
      const proof = { serverNonce: context.serverNonce, signature: testCase.signature };
      expect(formatProof(proof)).toBe(testCase.proof);
      expect(parseProof(testCase.proof)).toEqual(proof);
    }
  });

  it('refuses the step-ups and proofs it lists', () => {
    for (const { action, keyId, label, reason } of v.stepUp.invalid) {
      const stepUp: StepUp =
        action === 'renameDevice'
          ? { action, keyId, label: label ?? '' }
          : { action: 'revokeDevice', keyId };
      expect(() => stepUpSubject(stepUp), reason).toThrow(TypeError);
    }
    for (const { value, reason } of v.stepUp.invalidProofs) {
      expect(parseProof(value), reason).toBeUndefined();
    }
  });

  it('makes, hashes and parses codes', () => {
    const { codes } = v;
    expect(enrollmentCode(hex(codes.bytesHex))).toBe(codes.code);
    expect(toHex(enrollmentCodeHash(codes.code))).toBe(codes.codeHashHex);
    for (const { value, code } of codes.validCodes) {
      expect(parseEnrollmentCode(value)).toBe(code);
    }
    for (const { value, reason } of codes.invalidCodes) {
      expect(parseEnrollmentCode(value), reason).toBeUndefined();
    }
  });

  it('formats and parses recovery links', () => {
    const { codes } = v;
    const link = parseRecoveryLink(codes.link);
    expect(link && formatRecoveryAppLink(link)).toBe(codes.appLink);
    for (const valid of v.codes.validLinks) {
      const parsed = parseRecoveryLink(valid.value);
      expect(parsed, valid.value).toEqual({
        origin: valid.origin,
        code: valid.code,
        fingerprint: valid.fingerprint,
      });
      expect(parsed && formatRecoveryLink(parsed)).toBe(valid.link);
      expect(parsed && formatRecoveryAppLink(parsed)).toBe(valid.appLink ?? undefined);
    }
    for (const { value, reason } of codes.invalidLinks) {
      expect(parseRecoveryLink(value), reason).toBeUndefined();
    }
  });

  it('encodes and decodes recovery phrases', () => {
    for (const { entropyHex, phrase } of v.phrase.encodings) {
      expect(encodePhrase(hex(entropyHex))).toBe(phrase);
      expect(toHex(decodePhrase(phrase))).toBe(entropyHex);
    }
    for (const { typed, entropyHex } of v.phrase.decodings) {
      expect(toHex(decodePhrase(typed))).toBe(entropyHex);
    }
    for (const { typed, error, reason } of v.phrase.invalid) {
      expect(() => decodePhrase(typed), reason).toThrow(new PhraseError(error));
    }
  });

  it('derives the recovery keys and the commitment', () => {
    const { recovery } = v;
    const entropy = hex(recovery.entropyHex);
    expect(encodePhrase(entropy)).toBe(recovery.phrase);
    expect(toHex(deriveRecoverySeed(entropy))).toBe(recovery.recoverySeedHex);
    expect(toHex(deriveRecoveryBoxKey(entropy))).toBe(recovery.recoveryBoxPrivateHex);
    expect(recoveryPublicKeys(entropy)).toEqual({
      key: recovery.recoveryKey,
      boxKey: recovery.recoveryBoxPublic,
    });
    const commitment = recoveryCommitment(recovery.fingerprint, recovery.recoveryKey);
    expect(commitment).toBe(recovery.commitment);
  });

  it('builds and signs the recover message', () => {
    const { recover } = v.recovery;
    const device = signingKeyFromSeed(
      deriveMemberSeed(hex(recover.newMasterSeedHex), context.server),
    );
    expect(publicKeyString(device)).toBe(recover.deviceKey);
    expect(utf8(recoverMessage(context, recover.deviceKey))).toBe(recover.message);
    const entropy = hex(v.recovery.entropyHex);
    expect(signRecover(entropy, context, recover.deviceKey)).toBe(recover.recoverySignature);
    const key = v.recovery.recoveryKey;
    expect(verifyRecover(key, context, recover.deviceKey, recover.recoverySignature)).toBe(true);
    expect(signMemberAuth(device, context)).toBe(recover.memberSignature);
    expect(verifyMemberAuth(recover.deviceKey, context, recover.memberSignature)).toBe(true);
  });

  it('checks phrases against the kept recovery key', () => {
    for (const { typed, keptKey, result } of v.recovery.check) {
      expect(checkPhrase(typed, keptKey ?? undefined)).toBe(result);
    }
  });
});
