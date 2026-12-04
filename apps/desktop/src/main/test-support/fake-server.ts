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
import type {
  ErrorCode,
  JoinRequest,
  RecoverRequest,
  Role,
  SessionRequest,
} from '@partycast/protocol';
import { build } from '@partycast/testing';

import type { ApiRequest, JsonResponse, ServerNetwork } from '../servers/network';
import { apiError, FakeDevices } from './fake-devices';
import { FakeInbox } from './fake-inbox';
import { FakeLinking } from './fake-linking';
import { FakePhrase } from './fake-phrase';
import { FakeRelay } from './fake-relay';

type Route = 'discovery' | 'challenge' | 'session' | 'leave' | 'devices';

const json = (status: number, body: unknown): JsonResponse => ({ status, body });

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
    devices: [],
  };
  /** Whether discovery lists the `devices` identity feature. */
  devicesFeature = true;
  /** Whether discovery lists the `pairing` identity feature. */
  pairingFeature = true;
  /** Whether discovery lists the `inbox` identity feature. */
  inboxFeature = true;
  /** Whether discovery lists the `recoveryLinks` identity feature. */
  recoveryLinksFeature = true;
  /** The server password, which discovery then lists as `password` (joining §4). */
  password: string | undefined;
  /** Whether it takes requests to join with a nickname alone. */
  requests = false;
  /** Whether discovery lists the `recovery` identity feature: the recovery phrase. */
  recoveryFeature = true;
  /** The role its sessions say the member has; a test about roles sets it. */
  role: Role = 'member';
  /** Member keys as devices: `enroll` adds another key to a member, as linking would. */
  readonly devices = new FakeDevices((nonce) => this.take(nonce));
  readonly invitations = new Set<string>(['welcome']);
  /** Pairing slots on its own relay, device invitations and enrolling. */
  readonly linking = new FakeLinking(this.devices, new FakeRelay());
  /** Sibling messages between a member's keys. */
  readonly inbox = new FakeInbox(this.devices);
  /** The recovery phrase and recovering with it. */
  readonly phrase = new FakePhrase(
    this.devices,
    (nonce) => this.take(nonce),
    () => this.fingerprint,
  );
  /** Replaces a route's answer; may also reject, like an unreachable server. */
  readonly answers: Partial<Record<Route, (normal: JsonResponse) => Promise<JsonResponse>>> = {};
  /** The origin the server signs proofs for; another value models a relaying host. */
  configuredOrigin: string;
  /** Signs proofs with this key instead of its own, to model an impostor. */
  proofKey: KeyObject;
  private readonly privateKey: KeyObject;
  private readonly challenges = new Map<string, AuthContext>();
  private memberCount = 0;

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
    if (url === `${this.origin}/api/v1/auth/recover`) {
      this.received.session.push(body);
      const normal = this.phrase.recover(body as RecoverRequest);
      return this.answers.session?.(normal) ?? Promise.resolve(normal);
    }
    return this.route(url.endsWith('/auth/challenge') ? 'challenge' : 'session', url, body);
  }

  /** Leaving: the token is recorded, and the answer is `204` unless replaced. */
  delete(url: string, token: string): Promise<JsonResponse> {
    return this.route('leave', url, token);
  }

  /** The device endpoints; anything else on a session is `404`. */
  send(request: ApiRequest): Promise<JsonResponse> {
    this.received.devices.push(request);
    const path = request.url.startsWith(this.origin) ? request.url.slice(this.origin.length) : '';
    const normal =
      this.devices.answer(request, path) ??
      this.linking.answer(request, path) ??
      this.inbox.answer(request, path) ??
      this.phrase.answer(request, path) ??
      apiError(404, 'not_found');
    return this.answers.devices?.(normal) ?? Promise.resolve(normal);
  }

  /** Takes a challenge once, for sign-in or a step-up proof. */
  private take(nonce: string): AuthContext | undefined {
    const context = this.challenges.get(nonce);
    this.challenges.delete(nonce);
    return context;
  }

  private route(route: Route, url: string, body: unknown): Promise<JsonResponse> {
    this.received[route].push(body);
    const paths = {
      discovery: '/.well-known/partycast',
      challenge: '/api/v1/auth/challenge',
      session: '/api/v1/auth/session',
      leave: '/api/v1/me',
      devices: '/api/v1/me/devices',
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
      const features = [
        ...(this.devicesFeature ? (['devices'] as const) : []),
        ...(this.pairingFeature ? (['pairing'] as const) : []),
        ...(this.inboxFeature ? (['inbox'] as const) : []),
        ...(this.recoveryLinksFeature ? (['recoveryLinks'] as const) : []),
        ...(this.recoveryFeature ? (['recovery'] as const) : []),
      ];
      const identity = { features };
      const access = [
        'invite' as const,
        ...(this.requests ? (['request'] as const) : []),
        ...(this.password === undefined ? [] : (['password'] as const)),
      ];
      const discovery = { protocol: { min: 1, max: 1 }, server, identity, access };
      return json(200, build('Discovery', discovery));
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

  private session({ key, serverNonce, signature, join, enroll }: SessionRequest): JsonResponse {
    const context = this.take(serverNonce);
    if (!context || !verifyMemberAuth(key, context, signature)) {
      return apiError(401, 'authentication_failed');
    }
    const id = enroll
      ? this.linking.enroll(key, enroll.code)
      : (this.devices.member(key) ?? this.join(key, join));
    if (typeof id === 'string') {
      return apiError(403, id);
    }
    const member = build('Member', { id, nickname: join?.nickname ?? 'Member', role: this.role });
    const expiresAt = Math.floor(Date.now() / 1000) + 86_400;
    return json(200, build('Session', { member, token: this.devices.issue(key), expiresAt }));
  }

  private join(key: string, join: JoinRequest | undefined): number | ErrorCode {
    if (!join) {
      return this.devices.revoked.has(key) ? 'device_revoked' : 'not_a_member';
    }
    const refused = this.refusal(join);
    if (refused) {
      return refused;
    }
    const member = ++this.memberCount;
    this.devices.enroll(key, member);
    return member;
  }

  /** Why `join` gets no way in: an invitation, the password, or a request (joining §4). */
  private refusal(join: JoinRequest): ErrorCode | undefined {
    if (join.invitation !== undefined) {
      return this.invitations.delete(join.invitation) ? undefined : 'invitation_invalid';
    }
    if (join.password !== undefined && this.password !== undefined) {
      return join.password === this.password ? undefined : 'password_incorrect';
    }
    return this.requests ? undefined : 'invitation_invalid';
  }
}
