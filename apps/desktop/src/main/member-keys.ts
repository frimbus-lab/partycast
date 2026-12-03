// Per-server member keys derived from the device master seed (identity spec §5).
// Main process only: callers get public keys and signatures, never key material.

import {
  type AuthContext,
  deriveMemberSeed,
  formatProof,
  publicKeyString,
  type StepUp,
  signingKeyFromSeed,
  signMemberAuth,
  signStepUp,
} from '@partycast/identity';

/** A member's answer to a challenge: its public key and its signature. */
export interface MemberSignature {
  /** `ed25519:` public key derived for the server. */
  readonly key: string;
  /** Signature over the member message, base64url. */
  readonly signature: string;
}

/** The `ed25519:` key `masterSeed` derives for `fingerprint`. Throws on a malformed one. */
export function memberPublicKey(masterSeed: Uint8Array, fingerprint: string): string {
  return publicKeyString(signingKeyFromSeed(deriveMemberSeed(masterSeed, fingerprint)));
}

/** Signs the member message for `context` with the key derived for `context.server`. */
export function signMemberContext(masterSeed: Uint8Array, context: AuthContext): MemberSignature {
  const key = signingKeyFromSeed(deriveMemberSeed(masterSeed, context.server));
  return { key: publicKeyString(key), signature: signMemberAuth(key, context) };
}

/**
 * The `PartyCast-Proof` value for `stepUp` on the challenge in `context` (identity §12),
 * signed with the key derived for `context.server`. Throws `TypeError` where the spec
 * cannot encode the step-up, such as a label with a line feed.
 */
export function proveStepUp(masterSeed: Uint8Array, context: AuthContext, stepUp: StepUp): string {
  const key = signingKeyFromSeed(deriveMemberSeed(masterSeed, context.server));
  return formatProof({
    serverNonce: context.serverNonce,
    signature: signStepUp(key, context, stepUp),
  });
}
