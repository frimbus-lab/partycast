// The administration endpoints of one server (docs/spec/chat.md §2): channels and
// invitations. Server data is untrusted, so every
// answer is shape-checked for the fields the views read; `null` optionals become absent.

import type { Channel, CreateInvitation, Invitation, UpdateChannel } from '@partycast/protocol';

import type { ServerSummary } from '../../shared/servers';
import { isOptionalTime, isTime } from '../chat/api';
import type { RestClient, RestResult } from '../connection/rest';
import { isChannel, isCount, isId, isOptionalId, isRecord } from '../store/snapshot';

const isOptional = (check: (value: unknown) => boolean) => (value: unknown) =>
  value === undefined || value === null || check(value);
const isOptionalCount = isOptional(isCount);

export const isInvitation = (value: unknown): value is Invitation =>
  isRecord(value) &&
  isId(value.id) &&
  typeof value.role === 'string' &&
  isCount(value.uses) &&
  isOptionalCount(value.maxUses) &&
  isOptionalTime(value.expiresAt) &&
  isOptionalId(value.createdBy) &&
  isTime(value.createdAt);

/** `value` without the `null` a newer server may send for an absent field. */
function withoutNulls<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null)) as T;
}

/** `result`'s value if `check` accepts it, else `unexpected`. */
function checked<T>(result: RestResult<unknown>, check: (value: unknown) => value is T) {
  if (!result.ok) {
    return result;
  }
  return check(result.value)
    ? ({ ok: true, value: withoutNulls(result.value as T & object) } as const)
    : ({ ok: false, reason: 'unexpected' } as const);
}

export async function createChannel(rest: RestClient, name: string): Promise<RestResult<Channel>> {
  return checked(await rest.request('POST', '/channels', { name, kind: 'text' }), isChannel);
}

/** Renames or moves a channel; absent fields stay as they are. */
export async function updateChannel(
  rest: RestClient,
  id: number,
  update: UpdateChannel,
): Promise<RestResult<Channel>> {
  return checked(await rest.request('PATCH', `/channels/${id}`, update), isChannel);
}

/** Deletes a channel with all its messages. */
export function deleteChannel(rest: RestClient, id: number): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/channels/${id}`);
}

/**
 * Creates an invitation and resolves with its link, which is shown only once. The link is
 * built from the origin and fingerprint this device pinned, so a server cannot hand out a
 * link to somewhere else. Once the server has accepted the request the invitation exists,
 * so an answer without a usable link still succeeds, with no link: `undefined`.
 */
export async function createInvitation(
  rest: RestClient,
  server: Pick<ServerSummary, 'origin' | 'fingerprint'>,
  request: CreateInvitation,
): Promise<RestResult<string | undefined>> {
  const result = await rest.request<unknown>('POST', '/invitations', request);
  if (!result.ok) {
    return result;
  }
  const created = isRecord(result.value) ? result.value : {};
  const link = typeof created.link === 'string' ? invitationLink(server, created.link) : undefined;
  return { ok: true, value: isInvitation(created.invitation) ? link : undefined };
}

const CODE = /^[A-Za-z0-9]{1,64}$/;

/**
 * The invitation link `<origin>/i/<code>#<fingerprint>` (joining.md §1) for the code in
 * the server's `link`, or `undefined` unless that link names this server's origin and
 * pinned fingerprint around a well-formed code.
 */
export function invitationLink(
  server: Pick<ServerSummary, 'origin' | 'fingerprint'>,
  link: string,
): string | undefined {
  const prefix = `${server.origin}/i/`;
  const suffix = `#${server.fingerprint}`;
  if (!link.startsWith(prefix) || !link.endsWith(suffix)) {
    return undefined;
  }
  const code = link.slice(prefix.length, link.length - suffix.length);
  return CODE.test(code) ? `${prefix}${code}${suffix}` : undefined;
}
