import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  type AuthContext,
  deriveMemberSeed,
  fingerprint,
  isFingerprint,
  isOrigin,
  memberAuthMessage,
  parsePublicKey,
  publicKeyString,
  serverProofMessage,
  signingKeyFromSeed,
  signMemberAuth,
  signServerProof,
  verifyMemberAuth,
  verifyServerProof,
} from './index';

interface Invalid {
  value: string;
  reason: string;
}

interface Vectors {
  server: { seedHex: string; publicKey: string; fingerprint: string };
  member: { masterSeedHex: string; derivedSeedHex: string; publicKey: string };
  auth: {
    origin: string;
    serverNonce: string;
    clientNonce: string;
    issuedAt: number;
    memberMessage: string;
    memberSignature: string;
    serverMessage: string;
    serverSignature: string;
  };
  origins: { valid: string[]; invalid: string[] };
  invalid: { publicKeys: Invalid[]; memberSignatures: Invalid[] };
}

const vectorsPath = join(import.meta.dirname, '../../../docs/spec/test-vectors/identity-v1.json');
const v: Vectors = JSON.parse(readFileSync(vectorsPath, 'utf8'));
const hex = (text: string) => new Uint8Array(Buffer.from(text, 'hex'));
const context: AuthContext = {
  origin: v.auth.origin,
  server: v.server.fingerprint,
  serverNonce: v.auth.serverNonce,
  clientNonce: v.auth.clientNonce,
  issuedAt: v.auth.issuedAt,
};

describe('identity v1 test vectors', () => {
  it('derives the server public key and fingerprint', () => {
    const publicKey = publicKeyString(signingKeyFromSeed(hex(v.server.seedHex)));
    expect(publicKey).toBe(v.server.publicKey);
    expect(fingerprint(publicKey)).toBe(v.server.fingerprint);
  });

  it('derives the per-server member key', () => {
    const derived = deriveMemberSeed(hex(v.member.masterSeedHex), v.server.fingerprint);
    expect(Buffer.from(derived).toString('hex')).toBe(v.member.derivedSeedHex);
    expect(publicKeyString(signingKeyFromSeed(derived))).toBe(v.member.publicKey);
  });

  it('builds byte-identical messages', () => {
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    expect(decode(memberAuthMessage(context))).toBe(v.auth.memberMessage);
    expect(decode(serverProofMessage(context))).toBe(v.auth.serverMessage);
  });

  it('produces the deterministic signatures', () => {
    const memberKey = signingKeyFromSeed(hex(v.member.derivedSeedHex));
    expect(signMemberAuth(memberKey, context)).toBe(v.auth.memberSignature);
    const serverKey = signingKeyFromSeed(hex(v.server.seedHex));
    expect(signServerProof(serverKey, context)).toBe(v.auth.serverSignature);
  });

  it('classifies origins', () => {
    for (const origin of v.origins.valid) {
      expect(isOrigin(origin), origin).toBe(true);
    }
    for (const origin of v.origins.invalid) {
      expect(isOrigin(origin), origin).toBe(false);
    }
  });

  it('rejects every invalid vector', () => {
    for (const { value, reason } of v.invalid.publicKeys) {
      expect(() => parsePublicKey(value), reason).toThrow(TypeError);
    }
    for (const { value, reason } of v.invalid.memberSignatures) {
      expect(verifyMemberAuth(v.member.publicKey, context, value), reason).toBe(false);
    }
  });

  it('verifies the committed server proof only for its client nonce', () => {
    expect(verifyServerProof(v.server.publicKey, context, v.auth.serverSignature)).toBe(true);
    const replayed = { ...context, clientNonce: 'QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8' };
    expect(verifyServerProof(v.server.publicKey, replayed, v.auth.serverSignature)).toBe(false);
  });
});

describe('rejection rules', () => {
  it('binds member signatures to the server and its origin', () => {
    const otherServer = fingerprint(
      publicKeyString(signingKeyFromSeed(new Uint8Array(32).fill(9))),
    );
    for (const replayed of [
      { ...context, server: otherServer },
      { ...context, origin: 'https://relay.example.net' },
    ]) {
      expect(verifyMemberAuth(v.member.publicKey, replayed, v.auth.memberSignature)).toBe(false);
    }
  });

  it('refuses contexts the spec cannot encode', () => {
    for (const bad of [
      { ...context, issuedAt: 1.5 },
      { ...context, issuedAt: -1 },
      { ...context, issuedAt: 1e21 },
      { ...context, serverNonce: 'short' },
      { ...context, clientNonce: 'short' },
      { ...context, issuedAt: Number.MAX_SAFE_INTEGER + 1 },
      { ...context, origin: 'https://amigos.example.com/' },
    ]) {
      expect(() => memberAuthMessage(bad)).toThrow(TypeError);
    }
  });

  it('rejects malformed wire values', () => {
    expect(() => parsePublicKey('ed25519:abc')).toThrow(TypeError);
    expect(() => parsePublicKey('rsa:abc')).toThrow(TypeError);
    expect(isFingerprint('pc1-ABC')).toBe(false);
    expect(isFingerprint(`pc1-${'A'.repeat(32)}`)).toBe(false);
    expect(verifyServerProof(v.server.publicKey, context, 'short')).toBe(false);
    expect(verifyServerProof('ed25519:abc', context, v.auth.serverSignature)).toBe(false);
  });

  it('refuses seeds of the wrong length', () => {
    expect(() => signingKeyFromSeed(new Uint8Array(31))).toThrow(RangeError);
    expect(() => deriveMemberSeed(new Uint8Array(16), v.server.fingerprint)).toThrow(RangeError);
  });
});
