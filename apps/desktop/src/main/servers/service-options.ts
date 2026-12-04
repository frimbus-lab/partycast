// What the server service is given (`service.ts`): the registry, the network, the signer,
// the allowlist, the native confirmations, and who hears of what it does.

import type { Confirmations } from './confirmations';
import type { ServerNetwork } from './network';
import type { RateLimit } from './rate-limit';
import type { ServerEntry, ServerRegistry } from './registry';
import type { MemberSigner, SignedIn } from './sign-in';

/** The part of the network allowlist the service changes. */
export interface ServerAllowlist {
  addServer(origin: string): void;
  removeServer(origin: string): void;
  /** Allows the LiveKit URL a joined server gives, or withdraws it. */
  setMedia(origin: string, livekitUrl: string | undefined): void;
}

export interface ServerServiceOptions {
  readonly registry: ServerRegistry;
  readonly network: ServerNetwork;
  readonly sign: MemberSigner;
  readonly allowlist: ServerAllowlist;
  readonly confirm: Confirmations;
  /** Whether the operating system delivered this web link to the app (a deep link). */
  readonly openedByUser: (link: string) => boolean;
  /**
   * Limits `inspect` and `reach`, which make the main process contact any origin the
   * renderer names.
   */
  readonly inspectLimit: RateLimit;
  /** Unix seconds. */
  readonly now: () => number;
  /**
   * Hears each session this service obtains, on a server that lists devices, so this
   * device's key id there is learned (`devices/service.ts`).
   */
  readonly signedIn?: (origin: string, token: string) => void;
  /**
   * Hears every session this service obtains, so the main process's own device calls
   * reuse it and do not sign in again (`devices/sessions.ts`).
   */
  readonly obtained?: (origin: string, signedIn: SignedIn) => void;
  /**
   * Hears when this service starts signing in on a joined server, with the sign-in, so
   * the main process's own calls wait for that session and do not sign in as well
   * (`devices/sessions.ts`).
   */
  readonly obtaining?: (origin: string, signingIn: Promise<unknown>) => void;
  /** Hears each server this device became a member of with an invitation link (ADR 0032). */
  readonly joined?: (origin: string) => void;
  /** Hears each server this device left, once it is forgotten (ADR 0032). */
  readonly left?: (entry: ServerEntry) => void;
}

/** The identity feature a code needs: `devices` for a device invitation. */
export type EnrollFeature = 'devices' | 'recoveryLinks';
