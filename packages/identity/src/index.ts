// PartyCast identity specification v1 (docs/spec/identity.md).
//
// Runs in Node.js and the Electron main process only: private keys must never
// reach the renderer. Outputs must match docs/spec/test-vectors/identity-v1.json.

export {
  type AuthContext,
  memberAuthMessage,
  serverProofMessage,
  signMemberAuth,
  signServerProof,
  verifyMemberAuth,
  verifyServerProof,
} from './auth';
export { deriveMemberSeed, MEMBER_KEY_SALT } from './derive';
export {
  fingerprint,
  isFingerprint,
  parsePublicKey,
  publicKeyString,
  signingKeyFromSeed,
} from './keys';
export { isOrigin } from './origin';
