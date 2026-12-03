// The part of docs/spec/test-vectors/identity-devices-v1.json about pairing, sibling
// messages and the recovery snapshot.

interface Rejected {
  readonly value: string;
  readonly reason: string;
}

interface KeyShare {
  readonly privateHex: string;
  readonly public: string;
  readonly nonce: string;
}

interface FirstMessage {
  readonly plaintext: string;
  readonly ciphertextHex: string;
}

export interface SealedVectors {
  readonly pairing: {
    readonly slotBytesHex: string;
    readonly slot: string;
    readonly relay: string;
    readonly fingerprint: string;
    readonly shortCode: string;
    readonly appLink: string;
    readonly slots: {
      readonly decodings: readonly { readonly typed: string; readonly slot: string }[];
      readonly invalid: readonly Rejected[];
    };
    readonly invites: {
      readonly valid: readonly {
        readonly value: string;
        readonly relay: string;
        readonly slot: string;
        readonly fingerprint: string | null;
      }[];
      readonly invalid: readonly Rejected[];
    };
    readonly host: KeyShare;
    readonly guest: KeyShare;
    readonly handshake: {
      readonly commitment: string;
      readonly transcriptHex: string;
      readonly hostToGuestHex: string;
      readonly guestToHostHex: string;
      readonly comparisonCode: string;
      readonly guestFirst: FirstMessage;
      readonly hostFirst: FirstMessage;
    };
    readonly rejections: {
      readonly zeroKey: { readonly public: string; readonly reason: string };
      readonly mismatchedReveal: {
        readonly public: string;
        readonly nonce: string;
        readonly reason: string;
      };
    };
  };
  readonly sibling: {
    readonly senderMasterSeedHex: string;
    readonly senderDeviceId: string;
    readonly senderSignKey: string;
    readonly recipientMasterSeedHex: string;
    readonly recipientDeviceId: string;
    readonly fingerprint: string;
    readonly ikmEHex: string;
    readonly payload: string;
    readonly signed: string;
    readonly wire: string;
    readonly rejections: readonly {
      readonly payload: string;
      readonly wire: string;
      readonly error: 'unknownSender' | 'wrongServer' | 'wrongRecipient';
      readonly reason: string;
    }[];
  };
  readonly recovery: {
    readonly entropyHex: string;
    readonly snapshot: {
      readonly snapshot: string;
      readonly plaintextLength: number;
      readonly ikmEHex: string;
      readonly wire: string;
    };
  };
}
