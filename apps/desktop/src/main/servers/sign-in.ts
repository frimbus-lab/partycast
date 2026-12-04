// The client side of the sign-in handshake (identity spec §7, joining spec §2), run in
// the main process. Nothing is signed until the server has matched the pinned
// fingerprint and proved, over a fresh client nonce, that it holds the pinned key.

import { randomBytes } from 'node:crypto';

import { type AuthContext, verifyServerProof } from '@partycast/identity';
import { type AccessMode, API_V1, DISCOVERY_PATH, type SessionRequest } from '@partycast/protocol';

import { isGatewayFailure } from '../../shared/error-code';
import { CLIENT_PROTOCOL, type Result, type ServerProbe } from '../../shared/servers';
import type { MemberSignature } from '../member-keys';
import {
  type DecodedSession,
  type DiscoveryEssentials,
  decodeChallenge,
  decodeDiscovery,
  decodeErrorCode,
  decodeSession,
} from './decode';
import type { JsonResponse, ServerNetwork } from './network';
import { keyMatches } from './registry';
import { failure, success } from './result';

/** Where to sign in, and the fingerprint the server must have. */
export interface Pin {
  readonly origin: string;
  readonly fingerprint: string;
}

/** A server whose discovery document matched its pin. */
export interface DiscoveredServer {
  readonly name: string;
  /** The server's public key; its fingerprint is the pinned one. */
  readonly key: string;
  /** Its software and protocol versions, for diagnostics. */
  readonly probe: ServerProbe;
  /** Whether it lists a member's keys as devices (`identity.features`). */
  readonly devices: boolean;
  /** Whether it relays linking (`identity.features` lists `pairing`). */
  readonly pairing: boolean;
  /** Whether it carries sibling messages (`identity.features` lists `inbox`). */
  readonly inbox: boolean;
  /** Whether it takes recovery links (`identity.features` lists `recoveryLinks`). */
  readonly recoveryLinks: boolean;
  /** Whether members commit recovery phrases there (`identity.features` lists `recovery`). */
  readonly recovery: boolean;
  /** The ways to join it announces (discovery's `access`). */
  readonly access: readonly AccessMode[];
}

/** Signs a member message with the key for `context.server`; see `DeviceIdentity`. */
export type MemberSigner = (context: AuthContext) => MemberSignature;

/** What a sign-in may carry besides the signature: a `join`, or an `enroll` and a `label`. */
export type SessionExtra = Pick<SessionRequest, 'join' | 'enroll' | 'label'>;

export interface SignedIn {
  readonly server: DiscoveredServer;
  readonly session: DecodedSession;
}

/**
 * Fetches the discovery document and checks it against `pin` (discovery spec, client
 * checks): the fingerprint first, then the protocol range.
 */
export async function discover(
  network: ServerNetwork,
  pin: Pin,
): Promise<Result<DiscoveredServer>> {
  const discovery = await fetchDiscovery(network, pin.origin);
  return discovery.ok ? checkDiscovery(discovery.value, pin.fingerprint) : discovery;
}

/**
 * The server at `origin` as its discovery document presents it, for an origin this device
 * has no fingerprint for: the document's own key must match its own fingerprint, which the
 * caller shows the person before trusting it. Signs nothing.
 */
export async function discoverUnpinned(
  network: ServerNetwork,
  origin: string,
): Promise<Result<{ readonly pin: Pin; readonly server: DiscoveredServer }>> {
  const discovery = await fetchDiscovery(network, origin);
  if (!discovery.ok) {
    return discovery;
  }
  const { fingerprint } = discovery.value.server;
  const server = checkDiscovery(discovery.value, fingerprint);
  return server.ok ? success({ pin: { origin, fingerprint }, server: server.value }) : server;
}

async function fetchDiscovery(
  network: ServerNetwork,
  origin: string,
): Promise<Result<DiscoveryEssentials>> {
  const response = await reach(() => network.get(`${origin}${DISCOVERY_PATH}`));
  if (!response.ok) {
    return response;
  }
  const { status, body } = response.value;
  const discovery = status === 200 ? decodeDiscovery(body) : undefined;
  if (!discovery) {
    return failure(isGatewayFailure(status) ? 'server_down' : 'not_partycast');
  }
  return success(discovery);
}

/** `discovery` if its key has `fingerprint` and it speaks this client's protocol. */
function checkDiscovery(
  discovery: DiscoveryEssentials,
  fingerprint: string,
): Result<DiscoveredServer> {
  const { server, protocol, softwareVersion, media, livekitUrl } = discovery;
  if (server.fingerprint !== fingerprint || !keyMatches(server.key, fingerprint)) {
    return failure('fingerprint_mismatch');
  }
  if (protocol.min > CLIENT_PROTOCOL || protocol.max < CLIENT_PROTOCOL) {
    const update = protocol.min > CLIENT_PROTOCOL ? 'app' : 'server';
    return { ok: false, reason: 'incompatible', update };
  }
  const probe = { softwareVersion, protocol, media, ...(livekitUrl ? { livekitUrl } : {}) };
  const { devices, pairing, inbox, recoveryLinks, recovery, access } = discovery;
  const features = { devices, pairing, inbox, recoveryLinks, recovery, access };
  return success({ name: server.name, key: server.key, probe, ...features });
}

/** Runs the whole handshake and returns a session; `extra.join` makes a new key a member. */
export async function signIn(
  network: ServerNetwork,
  pin: Pin,
  sign: MemberSigner,
  extra?: SessionExtra,
): Promise<Result<SignedIn>> {
  const server = await discover(network, pin);
  return server.ok ? authenticate(network, pin, server.value, sign, extra) : server;
}

/**
 * The handshake after `discover` accepted `server`: challenge, proof, signature, session,
 * with `extra` in the session request (joining §2, §5).
 * Callers that must ask the user first run `discover`, ask, then call this.
 */
export async function authenticate(
  network: ServerNetwork,
  pin: Pin,
  server: DiscoveredServer,
  sign: MemberSigner,
  extra: SessionExtra = {},
): Promise<Result<SignedIn>> {
  const context = await challenge(network, pin, server.key);
  if (!context.ok) {
    return context;
  }
  const { key, signature } = sign(context.value);
  const request = { key, serverNonce: context.value.serverNonce, signature, ...extra };
  const response = await reach(() => network.post(`${pin.origin}${API_V1}/auth/session`, request));
  if (!response.ok) {
    return response;
  }
  const session = response.value.status === 200 ? decodeSession(response.value.body) : undefined;
  return session ? success({ server, session }) : serverFailure(response.value);
}

/**
 * Requests a challenge with a fresh client nonce and verifies the server's proof, for a
 * sign-in or a step-up proof (identity §12).
 */
export async function challenge(
  network: ServerNetwork,
  pin: Pin,
  serverKey: string,
): Promise<Result<AuthContext>> {
  const clientNonce = randomBytes(32).toString('base64url');
  const response = await reach(() =>
    network.post(`${pin.origin}${API_V1}/auth/challenge`, { clientNonce }),
  );
  if (!response.ok) {
    return response;
  }
  const decoded = response.value.status === 200 ? decodeChallenge(response.value.body) : undefined;
  if (!decoded) {
    return serverFailure(response.value);
  }
  const { serverNonce, issuedAt, proof } = decoded;
  const context = {
    origin: pin.origin,
    server: pin.fingerprint,
    serverNonce,
    clientNonce,
    issuedAt,
  };
  return verifyServerProof(serverKey, context, proof) ? success(context) : failure('proof_invalid');
}

/** A response, or `unreachable` when none arrived. */
export async function reach(request: () => Promise<JsonResponse>): Promise<Result<JsonResponse>> {
  try {
    return success(await request());
  } catch {
    return failure('unreachable');
  }
}

/**
 * The server's error code; `server_down` for a proxy's answer that the server behind it is
 * down; or `unexpected` for an answer the protocol does not allow.
 */
export function serverFailure(response: JsonResponse): Result<never> {
  const code = response.status >= 400 ? decodeErrorCode(response.body) : undefined;
  const reason = code ?? (isGatewayFailure(response.status) ? 'server_down' : 'unexpected');
  const { retryAfter } = response;
  return retryAfter === undefined ? failure(reason) : { ...failure(reason), retryAfter };
}
