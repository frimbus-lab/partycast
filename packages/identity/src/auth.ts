import { type KeyObject, sign, verify } from 'node:crypto';

import { base64url, decodeBase64url } from './encoding';
import { isFingerprint, parsePublicKey } from './keys';
import { isOrigin } from './origin';
import { hasCanonicalScalar } from './point';

/** The values both sides of one authentication exchange agree on. */
export interface AuthContext {
  /** Canonical origin of the invitation in use, e.g. `https://amigos.example.com`. */
  readonly origin: string;
  /** Server fingerprint (`pc1-…`). */
  readonly server: string;
  /** Server-issued challenge exactly as transmitted (unpadded base64url of 32 bytes). */
  readonly serverNonce: string;
  /** Client-chosen random value, sent with the challenge request (same encoding). */
  readonly clientNonce: string;
  /** Server's Unix seconds, at most `Number.MAX_SAFE_INTEGER`. */
  readonly issuedAt: number;
}

const encoder = new TextEncoder();

/** `msg(…)` of identity §6: the lines joined with LF, without a trailing LF, as UTF-8. */
export function lines(fields: readonly string[]): Uint8Array {
  return encoder.encode(fields.join('\n'));
}

/**
 * The first line `kind` and the five context lines of a challenge-bound message, throwing
 * `TypeError` if any field would break the spec's format.
 */
export function contextLines(kind: string, context: AuthContext): string[] {
  const { origin, server, serverNonce, clientNonce, issuedAt } = context;
  const nonces = [serverNonce, clientNonce].every((nonce) => decodeBase64url(nonce, 32));
  if (!isOrigin(origin) || !isFingerprint(server) || !nonces) {
    throw new TypeError('Invalid authentication context');
  }
  if (!isWireInteger(issuedAt)) {
    throw new TypeError('issuedAt must be a non-negative integer of Unix seconds');
  }
  return [kind, origin, server, serverNonce, clientNonce, String(issuedAt)];
}

/** An integer from 0 to 2^53 - 1, which every implementation holds exactly. */
export function isWireInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function message(kind: string, context: AuthContext): Uint8Array {
  return lines(contextLines(kind, context));
}

/**
 * Bytes a member signs. Binding the origin and fingerprint means a signature made
 * for one server, or relayed through another host, is never accepted elsewhere.
 * The server proof covers the client nonce, so a recorded proof cannot be replayed.
 */
export function memberAuthMessage(context: AuthContext): Uint8Array {
  return message('partycast-auth-v1', context);
}

/** Bytes a server signs to prove it holds the key behind its fingerprint. */
export function serverProofMessage(context: AuthContext): Uint8Array {
  return message('partycast-server-proof-v1', context);
}

/** Signs a member authentication challenge, returning the base64url signature. */
export function signMemberAuth(memberKey: KeyObject, context: AuthContext): string {
  return base64url(sign(null, memberAuthMessage(context), memberKey));
}

/** Signs a server proof; for servers and tests written in TypeScript. */
export function signServerProof(serverKey: KeyObject, context: AuthContext): string {
  return base64url(sign(null, serverProofMessage(context), serverKey));
}

/** Clients call this before trusting a server, with the key pinned from the invitation. */
export function verifyServerProof(
  serverPublicKey: string,
  context: AuthContext,
  signature: string,
): boolean {
  return verifySignature(serverPublicKey, () => serverProofMessage(context), signature);
}

/** Verifies a member signature; for servers and tests written in TypeScript. */
export function verifyMemberAuth(
  memberPublicKey: string,
  context: AuthContext,
  signature: string,
): boolean {
  return verifySignature(memberPublicKey, () => memberAuthMessage(context), signature);
}

/** Any malformed input is simply `false`: verifiers must not reveal which check failed. */
export function verifySignature(
  publicKey: string,
  data: () => Uint8Array,
  signature: string,
): boolean {
  const bytes = decodeBase64url(signature, 64);
  // Node's OpenSSL also rejects these signatures, so only Electron's BoringSSL can tell this
  // check apart (`mise run test:electron-crypto`).
  // Stryker disable next-line ConditionalExpression,BlockStatement: equivalent under OpenSSL
  if (!bytes || !hasCanonicalScalar(bytes)) {
    return false;
  }
  try {
    return verify(null, data(), parsePublicKey(publicKey), bytes);
  } catch {
    return false;
  }
}
