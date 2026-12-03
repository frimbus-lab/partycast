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
export { agree, boxPublicKey, isBoxPublicKey } from './box-key';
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
export { HPKE_ENC_BYTES, hpkeOpen, hpkeSeal } from './hpke';
export {
  fingerprint,
  isFingerprint,
  parsePublicKey,
  publicKeyString,
  signingKeyFromSeed,
} from './keys';
export { isOrigin } from './origin';
export {
  GuestPairing,
  type Handshake,
  HostPairing,
  MAX_PAIRING_PLAINTEXT,
  type PairingChannel,
  type PairingContext,
  PairingError,
  type PairingErrorReason,
  type PairingKeyShare,
  type PairingSecret,
  pairingCommitment,
} from './pairing';
export {
  formatPairingLink,
  formatShortCode,
  type PairingInvite,
  pairingSlot,
  parsePairingInvite,
  parsePairingSlot,
} from './pairing-code';
export {
  decodePhrase,
  encodePhrase,
  isPhraseWord,
  PhraseError,
  type PhraseErrorReason,
} from './phrase';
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
  recoveryChangeMessage,
  recoveryCommitment,
  recoveryPublicKeys,
  signRecover,
  signRecoveryChange,
  verifyRecover,
  verifyRecoveryChange,
} from './recovery';
export {
  MAX_SIBLING_SEALED,
  openSiblingMessage,
  SiblingError,
  type SiblingErrorReason,
  type SiblingPayload,
  type SiblingRecipient,
  sealSiblingMessage,
} from './sibling';
export {
  MAX_SNAPSHOT_SEALED,
  openSnapshot,
  type RecoverySnapshot,
  SNAPSHOT_STEP,
  type SnapshotServer,
  sealSnapshot,
  snapshotPlaintext,
} from './snapshot';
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
