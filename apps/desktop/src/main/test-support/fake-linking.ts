// The linking endpoints of the fake server: `POST /pairing` opens a slot on its relay
// (joining §6), `POST /me/device-invitations` makes a code after a real step-up proof
// (chat.md §11), and a sign-in with `enroll` redeems one (joining §5), with the order
// of checks and the `key_in_use` refusal the specification gives.

import { randomBytes } from 'node:crypto';

import { enrollmentCode, pairingSlot } from '@partycast/identity';
import type { ErrorCode } from '@partycast/protocol';

import type { ApiRequest, JsonResponse } from '../servers/network';
import { apiError, type FakeDevices } from './fake-devices';
import type { FakeRelay } from './fake-relay';

const json = (status: number, body: unknown): JsonResponse => ({ status, body });

interface Invitation {
  readonly member: number;
  used: boolean;
}

export class FakeLinking {
  /** Device invitations by code. */
  readonly invitations = new Map<string, Invitation>();
  /** The slots opened, in order. */
  readonly slots: string[] = [];

  constructor(
    private readonly devices: FakeDevices,
    readonly relay: FakeRelay,
  ) {}

  /** Answers a linking request, or `undefined` for another path. */
  answer(request: ApiRequest, path: string): JsonResponse | undefined {
    if (request.method !== 'POST') {
      return undefined;
    }
    if (path === '/api/v1/pairing') {
      return this.openSlot(request);
    }
    return path === '/api/v1/me/device-invitations' ? this.invite(request) : undefined;
  }

  /** A recovery link's code for `member`: redeemed like a device invitation (joining §5). */
  recoveryCode(member: number): string {
    const code = enrollmentCode(randomBytes(16));
    this.invitations.set(code, { member, used: false });
    return code;
  }

  /** Redeems `code` for `key`: the member it joins, or the error the server answers. */
  enroll(key: string, code: string): number | ErrorCode {
    const invitation = this.invitations.get(code.toLowerCase());
    if (!invitation || invitation.used) {
      return 'invitation_invalid';
    }
    const member = this.devices.member(key);
    if (member !== undefined) {
      return member === invitation.member ? member : 'key_in_use';
    }
    invitation.used = true;
    this.devices.enroll(key, invitation.member);
    return invitation.member;
  }

  private openSlot(request: ApiRequest): JsonResponse {
    if (this.devices.holder(request.token) === undefined) {
      return apiError(401, 'unauthorized');
    }
    const slot = pairingSlot(randomBytes(5));
    this.slots.push(slot);
    this.relay.open(slot);
    return json(201, { slot, expiresAt: Math.floor(Date.now() / 1000) + 600 });
  }

  private invite(request: ApiRequest): JsonResponse {
    const key = this.devices.holder(request.token);
    const member = key === undefined ? undefined : this.devices.member(key);
    if (key === undefined || member === undefined) {
      return apiError(401, 'unauthorized');
    }
    if (!this.devices.proven(key, request.proof, { action: 'deviceInvitation' })) {
      return apiError(401, 'authentication_failed');
    }
    const code = enrollmentCode(randomBytes(16));
    this.invitations.set(code, { member, used: false });
    const expiresAt = Math.floor(Date.now() / 1000) + 86_400;
    return json(201, { id: this.invitations.size, code, expiresAt });
  }
}
