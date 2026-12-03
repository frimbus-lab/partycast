// A test double of a PartyCast server behind the `ServerNetwork` port. It signs proofs
// and checks member signatures with the real @partycast/identity code, as
// partycast-server does, so sign-in tests exercise the real cryptography.

import { type KeyObject, randomBytes } from 'node:crypto';

import {
  type AuthContext,
  fingerprint,
  publicKeyString,
  signingKeyFromSeed,
  signServerProof,
  verifyMemberAuth,
} from '@partycast/identity';
import type { ErrorCode, JoinRequest, SessionRequest } from '@partycast/protocol';
import { build } from '@partycast/testing';

import type { JsonResponse, ServerNetwork } from '../servers/network';

type Route = 'discovery' | 'challenge' | 'session' | 'leave';

const json = (status: number, body: unknown): JsonResponse => ({ status, body });
const apiError = (status: number, error: ErrorCode) =>
  json(status, build('ApiError', { error, message: error }));

export class FakeServer implements ServerNetwork {
  readonly key: string;
  readonly fingerprint: string;
  readonly name = build('ServerInfo').name;
  /** Requests received, by route; tests assert that nothing was signed or sent. */
  readonly received: Record<Route, unknown[]> = {
    discovery: [],
    challenge: [],
    session: [],
    leave: [],
  };
  readonly members = new Map<string, number>();
  readonly invitations = new Set<string>(['welcome']);
  /** Replaces a route's answer; may also reject, like an unreachable server. */
  readonly answers: Partial<Record<Route, (normal: JsonResponse) => Promise<JsonResponse>>> = {};
  /** The origin the server signs proofs for; another value models a relaying host. */
  configuredOrigin: string;
  /** Signs proofs with this key instead of its own, to model an impostor. */
  proofKey: KeyObject;
  private readonly privateKey: KeyObject;
  private readonly challenges = new Map<string, AuthContext>();

  constructor(
    readonly origin: string,
    seed: Uint8Array = randomBytes(32),
  ) {
    this.privateKey = signingKeyFromSeed(seed);
    this.proofKey = this.privateKey;
    this.key = publicKeyString(this.privateKey);
    this.fingerprint = fingerprint(this.key);
    this.configuredOrigin = origin;
  }

  get(url: string): Promise<JsonResponse> {
    return this.route('discovery', url, undefined);
  }

  post(url: string, body: unknown): Promise<JsonResponse> {
    return this.route(url.endsWith('/auth/challenge') ? 'challenge' : 'session', url, body);
  }

  /** Leaving: the token is recorded, and the answer is `204` unless replaced. */
  delete(url: string, token: string): Promise<JsonResponse> {
    return this.route('leave', url, token);
  }

  private route(route: Route, url: string, body: unknown): Promise<JsonResponse> {
    this.received[route].push(body);
    const paths = {
      discovery: '/.well-known/partycast',
      challenge: '/api/v1/auth/challenge',
      session: '/api/v1/auth/session',
      leave: '/api/v1/me',
    };
    const normal =
      url === `${this.origin}${paths[route]}`
        ? this.answer(route, body)
        : apiError(404, 'not_found');
    return this.answers[route]?.(normal) ?? Promise.resolve(normal);
  }

  private answer(route: Route, body: unknown): JsonResponse {
    if (route === 'leave') {
      return json(204, undefined);
    }
    if (route === 'discovery') {
      const server = build('ServerInfo', {
        name: this.name,
        key: this.key,
        fingerprint: this.fingerprint,
      });
      return json(200, build('Discovery', { protocol: { min: 1, max: 1 }, server }));
    }
    return route === 'challenge'
      ? this.challenge(body as { clientNonce: string })
      : this.session(body as SessionRequest);
  }

  private challenge({ clientNonce }: { clientNonce: string }): JsonResponse {
    const serverNonce = randomBytes(32).toString('base64url');
    const issuedAt = Math.floor(Date.now() / 1000);
    const context = {
      origin: this.configuredOrigin,
      server: this.fingerprint,
      serverNonce,
      clientNonce,
      issuedAt,
    };
    this.challenges.set(serverNonce, context);
    const proof = signServerProof(this.proofKey, context);
    return json(200, build('Challenge', { serverNonce, issuedAt, proof }));
  }

  private session({ key, serverNonce, signature, join }: SessionRequest): JsonResponse {
    const context = this.challenges.get(serverNonce);
    this.challenges.delete(serverNonce);
    if (!context || !verifyMemberAuth(key, context, signature)) {
      return apiError(401, 'authentication_failed');
    }
    const id = this.members.get(key) ?? this.join(key, join);
    if (typeof id === 'string') {
      return apiError(403, id);
    }
    const member = build('Member', { id, nickname: join?.nickname ?? 'Member' });
    return json(200, build('Session', { member }));
  }

  private join(key: string, join: JoinRequest | undefined): number | ErrorCode {
    if (!join) {
      return 'not_a_member';
    }
    if (join.invitation === undefined || !this.invitations.delete(join.invitation)) {
      return 'invitation_invalid';
    }
    this.members.set(key, this.members.size + 1);
    return this.members.size;
  }
}
