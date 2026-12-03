// PartyCast identity specification v1 (docs/spec/identity.md).
//
// Runs in Node.js and the Electron main process only: private keys must never
// reach the renderer. Outputs must match docs/spec/test-vectors/identity-v1.json
// and identity-devices-v1.json.

export {
  type AuthContext,
  memberAuthMessage,
  serverProofMessage,
  signMemberAuth,
  signServerProof,
  verifyMemberAuth,
  verifyServerProof,
} from './auth';
export { boxPublicKey, isBoxPublicKey } from './box-key';
export {
  enrollmentCode,
  enrollmentCodeHash,
  formatRecoveryAppLink,
  formatRecoveryLink,
  parseEnrollmentCode,
  parseRecoveryLink,
  type RecoveryLink,
} from './code';
export { deriveMemberSeed, MEMBER_KEY_SALT } from './derive';
export {
  deriveSiblingBoxKey,
  deriveSiblingSigningSeed,
  deviceId,
  isDeviceId,
  SIBLING_BOX_SALT,
  SIBLING_SIGN_SALT,
  type SiblingPublicKeys,
  siblingPublicKeys,
} from './device';
export {
  fingerprint,
  isFingerprint,
  parsePublicKey,
  publicKeyString,
  signingKeyFromSeed,
} from './keys';
export { isOrigin } from './origin';
export { decodePhrase, encodePhrase, PhraseError, type PhraseErrorReason } from './phrase';
export {
  checkPhrase,
  deriveRecoveryBoxKey,
  deriveRecoverySeed,
  isRecoveryCommitment,
  type PhraseCheck,
  RECOVERY_BOX_SALT,
  RECOVERY_SIGN_SALT,
  type RecoveryPublicKeys,
  recoverMessage,
  recoveryCommitment,
  recoveryPublicKeys,
  signRecover,
  verifyRecover,
} from './recovery';
export {
  formatProof,
  parseProof,
  type StepUp,
  type StepUpProof,
  signStepUp,
  stepUpMessage,
  stepUpSubject,
  verifyStepUp,
} from './step-up';
