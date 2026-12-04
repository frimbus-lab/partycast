// The recovery phrase endpoints of the fake server (chat.md §14) and `POST /auth/recover`
// (joining §7): commitments per member, the seven-day wait unless a member's only key sets
// a first phrase, approval by another key, cancelling, snapshots, and recovering with both
// signatures checked by the real @partycast/identity code. Time is `Date.now`, which
// vitest's fake timers move.

import {
  type AuthContext,
  recoveryCommitment,
  type StepUp,
  verifyMemberAuth,
  verifyRecover,
} from '@partycast/identity';
import type { RecoverRequest } from '@partycast/protocol';
import { build } from '@partycast/testing';

import type { ApiRequest, JsonResponse } from '../servers/network';
import { apiError, type FakeDevices } from './fake-devices';

const WAIT_S = 7 * 24 * 60 * 60;
const json = (status: number, body: unknown): JsonResponse => ({ status, body });
const now = () => Math.floor(Date.now() / 1000);

interface Pending {
  readonly action: 'set' | 'replace' | 'remove';
  readonly commitment: string | null;
  readonly byKey: string;
  readonly at: number;
}

interface MemberPhrase {
  commitment: string | null;
  pending: Pending | null;
  snapshot: string | null;
}

export class FakePhrase {
  readonly members = new Map<number, MemberPhrase>();
  /** Keys that are banned: recovering with one is `403 banned`. */
  readonly banned = new Set<string>();
  /** Every commitment ever stored or pending here, for tests that look for one. */
  readonly seen = new Set<string>();

  constructor(
    private readonly devices: FakeDevices,
    private readonly take: (nonce: string) => AuthContext | undefined,
    private readonly fingerprint: () => string,
  ) {}

  /** The member's phrase as of now: a pending change whose wait is over took effect. */
  phraseOf(member: number): MemberPhrase {
    const phrase = this.members.get(member) ?? { commitment: null, pending: null, snapshot: null };
    const { pending } = phrase;
    if (pending && now() >= pending.at + WAIT_S) {
      phrase.commitment = pending.commitment;
      phrase.pending = null;
    }
    this.members.set(member, phrase);
    return phrase;
  }

  answer(request: ApiRequest, path: string): JsonResponse | undefined {
    if (!path.startsWith('/api/v1/me/recovery')) {
      return undefined;
    }
    const key = this.devices.holder(request.token);
    const member = key === undefined ? undefined : this.devices.member(key);
    if (key === undefined || member === undefined) {
      return apiError(401, 'unauthorized');
    }
    const route = `${request.method} ${path.slice('/api/v1/me/recovery'.length)}`;
    return this.route(route, request, { key, member });
  }

  private route(route: string, request: ApiRequest, who: { key: string; member: number }) {
    const phrase = this.phraseOf(who.member);
    switch (route) {
      case 'GET ':
        return json(200, this.describe(phrase, who.key));
      case 'PUT ':
      case 'DELETE ':
        return this.change(request, who, phrase);
      case 'POST /pending/approval':
        return this.approve(request, who.key, phrase);
      case 'DELETE /pending':
        return this.cancel(phrase);
      case 'PUT /snapshot':
        phrase.snapshot = (request.body as { sealed: string }).sealed;
        return json(204, undefined);
      default:
        return apiError(404, 'not_found');
    }
  }

  private change(request: ApiRequest, who: { key: string; member: number }, phrase: MemberPhrase) {
    const commitment =
      request.method === 'PUT' ? (request.body as { commitment: string }).commitment : null;
    if (!this.proven(who.key, request.proof, { action: 'recovery', commitment })) {
      return apiError(401, 'authentication_failed');
    }
    if (commitment !== null && this.takenBy(commitment, who.member)) {
      return apiError(409, 'key_in_use');
    }
    if (commitment === null && phrase.commitment === null) {
      return apiError(404, 'not_found');
    }
    if (commitment !== null) {
      this.seen.add(commitment);
    }
    const action = commitment === null ? 'remove' : phrase.commitment ? 'replace' : 'set';
    if (action === 'set' && this.devices.keysOf(who.member).length === 1) {
      phrase.commitment = commitment;
      phrase.pending = null;
      return json(200, this.describe(phrase, who.key));
    }
    phrase.pending = { action, commitment, byKey: who.key, at: now() };
    return json(202, this.describe(phrase, who.key));
  }

  private cancel(phrase: MemberPhrase): JsonResponse {
    if (!phrase.pending) {
      return apiError(404, 'not_found');
    }
    phrase.pending = null;
    return json(204, undefined);
  }

  private approve(request: ApiRequest, key: string, phrase: MemberPhrase) {
    const pending = phrase.pending;
    const commitment = pending?.commitment ?? '';
    const proven = this.proven(key, request.proof, { action: 'approveRecovery', commitment });
    if (!proven) {
      return apiError(401, 'authentication_failed');
    }
    if (pending?.action !== 'set' || pending.byKey === key) {
      return apiError(403, 'approval_not_allowed');
    }
    phrase.commitment = pending.commitment;
    phrase.pending = null;
    return json(200, this.describe(phrase, key));
  }

  /** `POST /auth/recover`, checked in the order of joining §7. */
  recover(body: RecoverRequest): JsonResponse {
    const context = this.take(body.serverNonce);
    const signed =
      context !== undefined &&
      verifyMemberAuth(body.key, context, body.signature) &&
      verifyRecover(body.recoveryKey, context, body.key, body.recoverySignature);
    if (!signed) {
      return apiError(401, 'authentication_failed');
    }
    if (this.banned.has(body.key)) {
      return apiError(403, 'banned');
    }
    const commitment = recoveryCommitment(this.fingerprint(), body.recoveryKey);
    const member = [...this.members.keys()].find((m) => this.phraseOf(m).commitment === commitment);
    if (member === undefined) {
      return apiError(401, 'authentication_failed');
    }
    return this.recovered(member, body);
  }

  private recovered(member: number, body: RecoverRequest): JsonResponse {
    const owner = this.devices.member(body.key);
    if (owner !== undefined && owner !== member) {
      return apiError(409, 'key_in_use');
    }
    if (body.newCommitment !== undefined && this.takenBy(body.newCommitment, member)) {
      return apiError(409, 'key_in_use');
    }
    if (owner === undefined) {
      this.devices.enroll(body.key, member);
    }
    const phrase = this.phraseOf(member);
    phrase.pending = null;
    if (body.signOutDevices !== false) {
      this.devices.revokeOthers(member, body.key);
    }
    if (body.newCommitment !== undefined) {
      phrase.commitment = body.newCommitment;
      this.seen.add(body.newCommitment);
    }
    const session = build('Session', {
      member: build('Member', { id: member }),
      token: this.devices.issue(body.key),
      expiresAt: now() + 86_400,
    });
    return json(200, { ...session, ...(phrase.snapshot ? { snapshot: phrase.snapshot } : {}) });
  }

  private takenBy(commitment: string, member: number): boolean {
    return [...this.members].some(
      ([m, p]) =>
        m !== member && (p.commitment === commitment || p.pending?.commitment === commitment),
    );
  }

  private proven(key: string, header: string | undefined, stepUp: StepUp): boolean {
    return this.devices.proven(key, header, stepUp);
  }

  private describe(phrase: MemberPhrase, key: string) {
    const { pending } = phrase;
    if (!pending) {
      return { set: phrase.commitment !== null };
    }
    const requestedBy = this.devices.idOf(pending.byKey) ?? 0;
    const approvable = pending.action === 'set' && pending.byKey !== key;
    const effectiveAt = pending.at + WAIT_S;
    return {
      set: phrase.commitment !== null,
      pending: { action: pending.action, effectiveAt, requestedBy, approvable },
    };
  }
}
