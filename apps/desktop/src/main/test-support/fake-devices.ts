// The device endpoints of the fake server (chat.md §11): each member key is a device with
// an id, revoking moves it aside, and renaming and revoking check a real step-up proof
// (identity §12) against the challenges the fake server issued.

import { type AuthContext, parseProof, type StepUp, verifyStepUp } from '@partycast/identity';
import type { Device, ErrorCode } from '@partycast/protocol';
import { build } from '@partycast/testing';

import type { ApiRequest, JsonResponse } from '../servers/network';

const json = (status: number, body: unknown): JsonResponse => ({ status, body });
export const apiError = (status: number, error: ErrorCode) =>
  json(status, build('ApiError', { error, message: error }));

interface Key {
  readonly id: number;
  readonly member: number;
  label?: string;
}

export class FakeDevices {
  private readonly keys = new Map<string, Key>();
  /** Revoked keys, by public key; signing in with one is `device_revoked`. */
  readonly revoked = new Map<string, Key>();
  private readonly tokens = new Map<string, string>();
  private nextId = 1;
  private nextToken = 1;

  /** Takes a challenge once, as the server does; `undefined` if unknown or used. */
  constructor(private readonly takeChallenge: (nonce: string) => AuthContext | undefined) {}

  /** Enrolls `key` for `member`, as a join or a device invitation would. */
  enroll(key: string, member: number): number {
    const id = this.nextId++;
    this.keys.set(key, { id, member });
    return id;
  }

  /** The current keys of `member`. */
  keysOf(member: number): string[] {
    return [...this.keys].flatMap(([key, k]) => (k.member === member ? [key] : []));
  }

  /** Revokes every key of `member` but `keep`, as a recovery that signs out the others does. */
  revokeOthers(member: number, keep: string): void {
    for (const [key, device] of [...this.keys].filter(
      ([k, d]) => d.member === member && k !== keep,
    )) {
      this.revoke([key, device]);
    }
  }

  /** Removes one key, as its member leaving the server would. */
  remove(key: string): void {
    this.keys.delete(key);
  }

  /** Removes every member, as kicking everyone would. */
  clear(): void {
    this.keys.clear();
  }

  member(key: string): number | undefined {
    return this.keys.get(key)?.member;
  }

  /** A new session token for `key`. */
  issue(key: string): string {
    const token = `token-${this.nextToken++}`;
    this.tokens.set(token, key);
    return token;
  }

  /** The key id and member of a live token's key. */
  session(token: string): { readonly id: number; readonly member: number } | undefined {
    const key = this.holder(token);
    return key === undefined ? undefined : this.keys.get(key);
  }

  /** The member whose current key has the id `id`. */
  memberOfId(id: number): number | undefined {
    return [...this.keys.values()].find((key) => key.id === id)?.member;
  }

  /** The key id of a current key. */
  idOf(key: string): number | undefined {
    return this.keys.get(key)?.id;
  }

  /** The key a live token belongs to. */
  holder(token: string): string | undefined {
    const key = this.tokens.get(token);
    return key !== undefined && this.keys.has(key) ? key : undefined;
  }

  /** Answers a device request, or `undefined` for another path. */
  answer(request: ApiRequest, path: string): JsonResponse | undefined {
    const match = /^\/api\/v1\/me\/devices(?:\/(\d+))?$/.exec(path);
    if (!match) {
      return undefined;
    }
    const key = this.tokens.get(request.token);
    const own = key === undefined ? undefined : this.keys.get(key);
    if (key === undefined || !own) {
      return apiError(401, 'unauthorized');
    }
    const id = match[1] === undefined ? undefined : Number(match[1]);
    if (request.method === 'GET' && id === undefined) {
      return json(200, this.list(key));
    }
    return id === undefined ? apiError(404, 'not_found') : this.change(request, { key, id });
  }

  private change(request: ApiRequest, { key, id }: { key: string; id: number }): JsonResponse {
    const label = (request.body as { label?: string } | undefined)?.label ?? '';
    const stepUp: StepUp =
      request.method === 'PATCH'
        ? { action: 'renameDevice', keyId: id, label }
        : { action: 'revokeDevice', keyId: id };
    if (!this.proven(key, request.proof, stepUp)) {
      return apiError(401, 'authentication_failed');
    }
    const target = [...this.keys].find(
      ([, k]) => k.id === id && k.member === this.keys.get(key)?.member,
    );
    if (!target) {
      return apiError(404, 'not_found');
    }
    return request.method === 'PATCH' ? this.rename(target, label) : this.revoke(target);
  }

  private rename([, device]: [string, Key], label: string): JsonResponse {
    device.label = label.trim();
    return json(200, this.describe(device, false));
  }

  private revoke([key, device]: [string, Key]): JsonResponse {
    const siblings = [...this.keys.values()].filter((k) => k.member === device.member);
    if (siblings.length === 1) {
      return apiError(409, 'last_device');
    }
    this.keys.delete(key);
    this.revoked.set(key, device);
    for (const [token, holder] of this.tokens) {
      if (holder === key) {
        this.tokens.delete(token);
      }
    }
    return json(204, undefined);
  }

  /** Whether `header` is a step-up proof by `key` for `stepUp` over a challenge issued. */
  proven(key: string, header: string | undefined, stepUp: StepUp): boolean {
    const proof = header === undefined ? undefined : parseProof(header);
    const context = proof && this.takeChallenge(proof.serverNonce);
    return Boolean(context && proof && verifyStepUp(key, context, stepUp, proof.signature));
  }

  private list(asking: string): Device[] {
    const member = this.keys.get(asking)?.member;
    return [...this.keys]
      .filter(([, key]) => key.member === member)
      .map(([key, device]) => this.describe(device, key === asking));
  }

  private describe(device: Key, current: boolean): Device {
    const { id, label } = device;
    return build('Device', { id, current, label, addedBy: undefined, lastSeenAt: undefined });
  }
}
