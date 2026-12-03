// Server registry and sign-in types shared by the main process and the renderer.
// The renderer receives these summaries and session tokens, never keys (ADR 0008).

import type { AccessMode, ErrorCode, MediaFeature, Member } from '@partycast/protocol';

/** A server this device has joined, as the renderer sees it. */
export interface ServerSummary {
  /** Canonical origin; the renderer sends API and realtime requests here. */
  readonly origin: string;
  /** The `pc1-…` fingerprint pinned when the server was joined. */
  readonly fingerprint: string;
  /** Community name from the discovery document. */
  readonly name: string;
  /** Unix seconds when this device joined. */
  readonly addedAt: number;
}

/**
 * A server reached by its address (joining.md §4), once the person trusted its
 * fingerprint, or one this device has joined already.
 */
export interface AddressPreview {
  readonly origin: string;
  readonly fingerprint: string;
  /** Community name from the discovery document. */
  readonly name: string;
  /** The ways to join it announces (discovery's `access`). */
  readonly access: readonly AccessMode[];
  /** Whether this device has already joined it. */
  readonly joined: boolean;
}

/** What an invitation link points to, checked against its pinned fingerprint. */
export interface InvitationPreview {
  readonly origin: string;
  readonly fingerprint: string;
  /** Community name from the discovery document. */
  readonly name: string;
  /** Whether this device has already joined the server with this fingerprint. */
  readonly joined: boolean;
  /**
   * The fingerprint this device pinned for the origin when it joined, or `null` if it has
   * not. When it differs from `fingerprint`, the server key has changed (a reinstall, or a
   * domain takeover): `join` refuses with `pin_conflict` until the user forgets the server.
   */
  readonly pinnedFingerprint: string | null;
}

/** A fresh session on a registered server. */
export interface ServerSession {
  readonly server: ServerSummary;
  /** Bearer token for the server's HTTP API and realtime WebSocket. */
  readonly token: string;
  /** Unix seconds; sign in again before then. */
  readonly expiresAt: number;
  readonly member: Member;
  /** The media features the server offered at sign-in; none means chat only. */
  readonly media: readonly MediaFeature[];
  /** Where voice connects to LiveKit; the server's own origin when absent. */
  readonly livekitUrl?: string;
  /** Whether the server takes recovery links (`identity.features`); absent reads as not. */
  readonly recoveryLinks?: boolean;
  /** Whether it lists members' devices (`identity.features`); absent reads as not. */
  readonly devices?: boolean;
  /** Whether members commit recovery phrases there (`identity.features`); absent: not. */
  readonly recovery?: boolean;
  /** The ways to join it announced at sign-in (discovery's `access`); absent: unknown. */
  readonly access?: readonly AccessMode[];
}

/** The protocol major version this client implements. */
export const CLIENT_PROTOCOL = 1;

/** What a joined server's discovery document says now, for diagnostics. */
export interface ServerProbe {
  /** Diagnostic only; never gate features on it. */
  readonly softwareVersion: string;
  /** The protocol major versions the server speaks. */
  readonly protocol: { readonly min: number; readonly max: number };
  /** The media features it offers; none means chat only. */
  readonly media: readonly MediaFeature[];
  /** Its `media.livekitUrl`, when it gives one this client may connect to. */
  readonly livekitUrl?: string;
}

/** Failures before the server answers a sign-in, detected by the client itself. */
export type ConnectionFailure =
  /** No response: DNS, connection, TLS or timeout. */
  | 'unreachable'
  /** A reverse proxy in front of the server answered that the server is down (502, 52x…). */
  | 'server_down'
  /** The origin answered, but not with a PartyCast discovery document. */
  | 'not_partycast'
  /** The server's key does not match the fingerprint pinned from the invitation. */
  | 'fingerprint_mismatch'
  /** The server could not prove it holds the pinned key. */
  | 'proof_invalid'
  /** The server answered in a way the protocol does not allow. */
  | 'unexpected';

/** Requests the client refuses before contacting any server. */
export type RequestFailure =
  /** The invitation link is malformed (docs/spec/joining.md §1). */
  | 'invalid_link'
  /** `signIn` was called for an origin this device has not joined. */
  | 'not_joined'
  /** An argument from the renderer had the wrong type or size. */
  | 'invalid_request'
  /** The origin is pinned to another fingerprint; forget the server before joining again. */
  | 'pin_conflict'
  /** The user declined the confirmation the main process showed. */
  | 'cancelled'
  /** A typed server address is not an origin and nothing else (joining.md §4). */
  | 'invalid_address'
  /** A typed fingerprint is not one (identity §3). */
  | 'invalid_fingerprint';

/** Why a server call failed: a closed set the renderer can translate. */
export type ServerFailure =
  | {
      readonly reason: ConnectionFailure | RequestFailure | ErrorCode;
      /** Seconds the server asked to wait before trying again (`Retry-After`), if it did. */
      readonly retryAfter?: number;
    }
  /** No protocol version in common; `update` says which side is too old. */
  | { readonly reason: 'incompatible'; readonly update: 'app' | 'server' };

/** The outcome of a call over IPC: failures are values, never thrown errors. */
export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | ({ readonly ok: false } & ServerFailure);
