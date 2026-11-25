/** Contract between the Electron main process and the renderer, exposed as `window.partycast`. */

/** How the device master seed is protected at rest. */
export type SeedProtection = 'os' | 'none';

export interface IdentityStatus {
  /** `none` means no OS keystore was available, so the seed file is unencrypted. */
  readonly protection: SeedProtection;
}

export interface DesktopApi {
  readonly identity: {
    status(): Promise<IdentityStatus>;
    /** The `ed25519:` public key this device presents to the server with `fingerprint`. */
    memberPublicKey(fingerprint: string): Promise<string>;
  };
}

export const IpcChannel = {
  identityStatus: 'identity:status',
  memberPublicKey: 'identity:member-public-key',
} as const;
