import { type KeyObject, sign } from 'node:crypto';

import { type AuthContext, contextLines, isWireInteger, lines, verifySignature } from './auth';
import { base64url, decodeBase64url } from './encoding';
import { isRecoveryCommitment } from './recovery';

/** The action a step-up proof authorizes, with what its subject is built from (identity §12). */
export type StepUp =
  | { readonly action: 'deviceInvitation' }
  | { readonly action: 'revokeDevice'; readonly keyId: number }
  | { readonly action: 'renameDevice'; readonly keyId: number; readonly label: string }
  /** `commitment: null` removes the phrase. */
  | { readonly action: 'recovery'; readonly commitment: string | null }
  | { readonly action: 'approveRecovery'; readonly commitment: string };

function keyIdText(keyId: number): string {
  if (!isWireInteger(keyId)) {
    throw new TypeError('A key id must be an integer from 0 to 2^53 - 1');
  }
  return String(keyId);
}

function commitmentText(commitment: string): string {
  if (!isRecoveryCommitment(commitment)) {
    throw new TypeError('A recovery commitment must be b64u of 32 bytes');
  }
  return commitment;
}

/** The subject line(s) of `stepUp`, throwing `TypeError` where the spec cannot encode it. */
export function stepUpSubject(stepUp: StepUp): string {
  switch (stepUp.action) {
    case 'deviceInvitation':
      return '';
    case 'revokeDevice':
      return keyIdText(stepUp.keyId);
    case 'renameDevice':
      if (stepUp.label.includes('\n')) {
        throw new TypeError('A device label must not contain a line feed');
      }
      return `${keyIdText(stepUp.keyId)}\n${stepUp.label}`;
    case 'recovery':
      return stepUp.commitment === null ? '-' : commitmentText(stepUp.commitment);
    case 'approveRecovery':
      return commitmentText(stepUp.commitment);
  }
}

/** Bytes the session's member key signs to authorize `stepUp`. */
export function stepUpMessage(context: AuthContext, stepUp: StepUp): Uint8Array {
  const subject = stepUpSubject(stepUp);
  return lines([...contextLines('partycast-step-up-v1', context), stepUp.action, subject]);
}

/** Signs a step-up message, returning the `b64u` signature. */
export function signStepUp(memberKey: KeyObject, context: AuthContext, stepUp: StepUp): string {
  return base64url(sign(null, stepUpMessage(context, stepUp), memberKey));
}

/** Verifies a step-up signature; any malformed input is `false`. */
export function verifyStepUp(
  memberPublicKey: string,
  context: AuthContext,
  stepUp: StepUp,
  signature: string,
): boolean {
  return verifySignature(memberPublicKey, () => stepUpMessage(context, stepUp), signature);
}

/** The parts of a `PartyCast-Proof` header value. */
export interface StepUpProof {
  readonly serverNonce: string;
  readonly signature: string;
}

/** `<server_nonce> <signature>`, the value of the `PartyCast-Proof` header. */
export function formatProof({ serverNonce, signature }: StepUpProof): string {
  if (!parseProof(`${serverNonce} ${signature}`)) {
    throw new TypeError('A proof needs a nonce and a signature');
  }
  return `${serverNonce} ${signature}`;
}

/** The proof in a header value, or `undefined` unless it is exactly a nonce, a space and a signature. */
export function parseProof(value: string): StepUpProof | undefined {
  const match = /^(\S*) (\S*)$/.exec(value);
  if (match === null) {
    return undefined;
  }
  const [, serverNonce, signature] = match as unknown as [string, string, string];
  const valid = decodeBase64url(serverNonce, 32) && decodeBase64url(signature, 64);
  return valid ? { serverNonce, signature } : undefined;
}
