// The member's own device endpoints (chat.md §11), called by the main process on a
// session of its own: list, rename and revoke, the last two with a step-up proof. Server
// data is untrusted: a device that does not decode is dropped, an unknown `enrolledVia`
// reads as `unknown`, as the spec asks.

import type { Device, EnrolledVia } from '@partycast/protocol';
import { API_V1 } from '@partycast/protocol';

import type { Result } from '../../shared/servers';
import type { ServerNetwork } from '../servers/network';
import { success } from '../servers/result';
import { reach, serverFailure } from '../servers/sign-in';

const ENROLLED_VIA: Readonly<Record<EnrolledVia, true>> = {
  join: true,
  device: true,
  recoveryLink: true,
  recoveryPhrase: true,
  unknown: true,
};

/** Where and as whom to call: a server origin and a session token there. */
export interface OnSession {
  readonly origin: string;
  readonly token: string;
}

export async function listDevices(
  network: ServerNetwork,
  { origin, token }: OnSession,
): Promise<Result<Device[]>> {
  const url = `${origin}${API_V1}/me/devices`;
  const response = await reach(() => network.send({ method: 'GET', url, token }));
  if (!response.ok) {
    return response;
  }
  const devices = response.value.status === 200 ? decodeDevices(response.value.body) : undefined;
  return devices ? success(devices) : serverFailure(response.value);
}

/** `PATCH /me/devices/{keyId}` with `label` exactly as the proof signed it. */
export async function renameDevice(
  network: ServerNetwork,
  request: OnSession & { readonly keyId: number; readonly label: string; readonly proof: string },
): Promise<Result<null>> {
  const { origin, token, keyId, label, proof } = request;
  const url = `${origin}${API_V1}/me/devices/${keyId}`;
  const body = { label };
  const response = await reach(() => network.send({ method: 'PATCH', url, token, body, proof }));
  if (!response.ok) {
    return response;
  }
  return response.value.status === 200 ? success(null) : serverFailure(response.value);
}

/** `DELETE /me/devices/{keyId}`. */
export async function revokeDevice(
  network: ServerNetwork,
  request: OnSession & { readonly keyId: number; readonly proof: string },
): Promise<Result<null>> {
  const { origin, token, keyId, proof } = request;
  const url = `${origin}${API_V1}/me/devices/${keyId}`;
  const response = await reach(() => network.send({ method: 'DELETE', url, token, proof }));
  if (!response.ok) {
    return response;
  }
  return response.value.status === 204 ? success(null) : serverFailure(response.value);
}

/** The devices in a `Device[]` body, dropping those that do not decode; `undefined` if no list. */
export function decodeDevices(body: unknown): Device[] | undefined {
  if (!Array.isArray(body)) {
    return undefined;
  }
  return body.flatMap((value: unknown) => {
    const device = decodeDevice(value);
    return device ? [device] : [];
  });
}

function decodeDevice(value: unknown): Device | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { id, label, enrolledVia, addedAt, addedBy, lastSeenAt, current } = value as Fields;
  if (!isWireInteger(id) || !isWireInteger(addedAt) || typeof current !== 'boolean') {
    return undefined;
  }
  const known = typeof enrolledVia === 'string' && Object.hasOwn(ENROLLED_VIA, enrolledVia);
  return {
    id,
    enrolledVia: known ? (enrolledVia as EnrolledVia) : 'unknown',
    addedAt,
    current,
    ...(typeof label === 'string' ? { label } : {}),
    ...(isWireInteger(addedBy) ? { addedBy } : {}),
    ...(isWireInteger(lastSeenAt) ? { lastSeenAt } : {}),
  };
}

type Fields = Readonly<Record<string, unknown>>;

function isWireInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}
