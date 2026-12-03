// The server's access (joining.md §4): whether a password is set and the role it grants,
// setting or changing the password, and removing it. The password goes out in one request
// body and is kept nowhere else here; the server never sends it back.

import type { Role, ServerAccess } from '@partycast/protocol';

import { isOptionalTime } from '../chat/api';
import type { RestClient, RestResult } from '../connection/rest';
import { isRecord } from '../store/snapshot';

/** The roles a password may grant; any other is `400 bad_request`. */
export const PASSWORD_ROLES = ['newMember', 'member'] as const satisfies readonly Role[];
export type PasswordRole = (typeof PASSWORD_ROLES)[number];

/** Password length in Unicode scalar values, after NFC normalization. */
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 128;

export type PasswordProblem = 'tooShort' | 'tooLong';

/** Why the server would refuse `password`, or `undefined` if it fits the length rule. */
export function passwordProblem(password: string): PasswordProblem | undefined {
  const length = [...password.normalize('NFC')].length;
  if (length < MIN_PASSWORD) {
    return 'tooShort';
  }
  return length > MAX_PASSWORD ? 'tooLong' : undefined;
}

/** A role from the server as a password role; a newer one reads as `newMember`. */
export function passwordRole(role: string): PasswordRole {
  return role === 'member' ? 'member' : 'newMember';
}

const isServerAccess = (value: unknown): value is ServerAccess =>
  isRecord(value) &&
  isRecord(value.password) &&
  typeof value.password.set === 'boolean' &&
  typeof value.password.role === 'string' &&
  isOptionalTime(value.password.changedAt);

export async function fetchServerAccess(rest: RestClient): Promise<RestResult<ServerAccess>> {
  const result = await rest.get('/server/access');
  if (!result.ok) {
    return result;
  }
  if (!isServerAccess(result.value)) {
    return { ok: false, reason: 'unexpected' };
  }
  const { changedAt, ...password } = result.value.password;
  return {
    ok: true,
    value: { password: changedAt == null ? password : { ...password, changedAt } },
  };
}

/** Sets or changes the password, and the role people who join with it get. */
export function setServerPassword(
  rest: RestClient,
  password: string,
  role: PasswordRole,
): Promise<RestResult<null>> {
  return rest.request<null>('PUT', '/server/password', { password, role });
}

/** Removes the password; nobody can join with it any more. */
export function removeServerPassword(rest: RestClient): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', '/server/password');
}
