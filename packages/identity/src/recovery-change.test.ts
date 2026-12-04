// identity-devices-v1.json, the recovery change of identity §16.1: a phrase's recovery key
// signs the keys that replace it, or their removal, and nothing else verifies.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  recoveryChangeMessage,
  recoveryPublicKeys,
  signRecoveryChange,
  verifyRecoveryChange,
} from './index';
import type { Vectors } from './test-support/devices-vectors';

const path = join(import.meta.dirname, '../../../docs/spec/test-vectors/identity-devices-v1.json');
const v: Vectors = JSON.parse(readFileSync(path, 'utf8'));
const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('identity-devices-v1.json, recovery changes', () => {
  const { recovery } = v;
  const { change } = recovery;
  const current = recovery.recoveryKey;
  const next = { key: change.nextKey, boxKey: change.nextBoxPublic };

  it('derives the next keys and builds both messages', () => {
    expect(recoveryPublicKeys(hex(change.nextEntropyHex))).toEqual(next);
    expect(utf8(recoveryChangeMessage(current, next))).toBe(change.message);
    expect(utf8(recoveryChangeMessage(current, null))).toBe(change.removalMessage);
  });

  it('signs a replacement and a removal with the current phrase', () => {
    const entropy = hex(recovery.entropyHex);
    expect(signRecoveryChange(entropy, next)).toBe(change.signature);
    expect(signRecoveryChange(entropy, null)).toBe(change.removalSignature);
  });

  it('verifies only the change that was signed, by the key that signed it', () => {
    expect(verifyRecoveryChange(current, next, change.signature)).toBe(true);
    expect(verifyRecoveryChange(current, null, change.removalSignature)).toBe(true);
    expect(verifyRecoveryChange(current, null, change.signature)).toBe(false);
    expect(verifyRecoveryChange(change.nextKey, next, change.signature)).toBe(false);
    const swapped = { key: change.nextKey, boxKey: recovery.recoveryBoxPublic };
    expect(verifyRecoveryChange(current, swapped, change.signature)).toBe(false);
    expect(verifyRecoveryChange(current, next, 'not a signature')).toBe(false);
  });

  it('refuses to build a message that names no ed25519 key', () => {
    expect(() => recoveryChangeMessage('nope', next)).toThrow(TypeError);
    expect(() => recoveryChangeMessage(current, { ...next, key: 'nope' })).toThrow(TypeError);
  });
});
