// The shape of docs/spec/test-vectors/identity-devices-v1.json.

import type { PhraseErrorReason } from '../phrase';
import type { PhraseCheck } from '../recovery';

interface Rejected {
  readonly value: string;
  readonly reason: string;
}

interface StepUpCase {
  readonly action: string;
  readonly subject: string;
  readonly message: string;
  readonly signature: string;
  readonly proof: string;
}

interface ValidLink {
  readonly value: string;
  readonly origin: string;
  readonly code: string;
  readonly fingerprint: string;
  readonly link: string;
  readonly appLink: string | null;
}

export interface Vectors {
  readonly device: {
    readonly masterSeedHex: string;
    readonly siblingSignSeedHex: string;
    readonly siblingSignKey: string;
    readonly siblingBoxPrivateHex: string;
    readonly siblingBoxPublic: string;
    readonly deviceId: string;
  };
  readonly stepUp: {
    readonly origin: string;
    readonly fingerprint: string;
    readonly serverNonce: string;
    readonly clientNonce: string;
    readonly issuedAt: number;
    readonly memberKey: string;
    readonly cases: readonly StepUpCase[];
    readonly invalid: readonly {
      readonly action: 'renameDevice' | 'revokeDevice';
      readonly keyId: number;
      readonly label?: string;
      readonly reason: string;
    }[];
    readonly invalidProofs: readonly Rejected[];
  };
  readonly codes: {
    readonly bytesHex: string;
    readonly code: string;
    readonly codeHashHex: string;
    readonly link: string;
    readonly appLink: string;
    readonly validCodes: readonly { readonly value: string; readonly code: string }[];
    readonly invalidCodes: readonly Rejected[];
    readonly validLinks: readonly ValidLink[];
    readonly invalidLinks: readonly Rejected[];
  };
  readonly phrase: {
    readonly encodings: readonly { readonly entropyHex: string; readonly phrase: string }[];
    readonly decodings: readonly { readonly typed: string; readonly entropyHex: string }[];
    readonly invalid: readonly {
      readonly typed: string;
      readonly error: PhraseErrorReason;
      readonly reason: string;
    }[];
  };
  readonly recovery: {
    readonly entropyHex: string;
    readonly phrase: string;
    readonly recoverySeedHex: string;
    readonly recoveryKey: string;
    readonly recoveryBoxPrivateHex: string;
    readonly recoveryBoxPublic: string;
    readonly fingerprint: string;
    readonly commitment: string;
    readonly recover: {
      readonly newMasterSeedHex: string;
      readonly deviceKey: string;
      readonly message: string;
      readonly recoverySignature: string;
      readonly memberSignature: string;
    };
    readonly change: {
      readonly nextEntropyHex: string;
      readonly nextKey: string;
      readonly nextBoxPublic: string;
      readonly message: string;
      readonly signature: string;
      readonly removalMessage: string;
      readonly removalSignature: string;
    };
    readonly check: readonly {
      readonly typed: string;
      readonly keptKey: string | null;
      readonly result: PhraseCheck;
    }[];
  };
}
