// The administration endpoints of one server (docs/spec/chat.md §2, §4, §7): channels,
// members' roles, invitations, the audit log and the server's version. Server data is
// untrusted, so every answer is shape-checked for the fields the views read; `null`
// optionals become absent.

import type {
  AuditEntry,
  Ban,
  Channel,
  CreateInvitation,
  Invitation,
  Member,
  Role,
  ServerProfile,
  ServerVersion,
  UpdateChannel,
} from '@partycast/protocol';

import type { ServerSummary } from '../../shared/servers';
import { isOptionalTime, isTime } from '../chat/api';
import type { RestClient, RestResult } from '../connection/rest';
import {
  isChannel,
  isCount,
  isId,
  isMember,
  isOptionalId,
  isRecord,
  listOf,
} from '../store/snapshot';

/** Audit entries per page: the server's default. */
export const AUDIT_PAGE_SIZE = 50;

const isOptional = (check: (value: unknown) => boolean) => (value: unknown) =>
  value === undefined || value === null || check(value);
const isOptionalCount = isOptional(isCount);
const isOptionalText = isOptional((value) => typeof value === 'string');

export const isInvitation = (value: unknown): value is Invitation =>
  isRecord(value) &&
  isId(value.id) &&
  typeof value.role === 'string' &&
  isCount(value.uses) &&
  isOptionalCount(value.maxUses) &&
  isOptionalTime(value.expiresAt) &&
  isOptionalId(value.createdBy) &&
  isOptionalText(value.creatorNickname) &&
  isTime(value.createdAt);

export const isAuditEntry = (value: unknown): value is AuditEntry =>
  isRecord(value) &&
  isId(value.id) &&
  isTime(value.at) &&
  isOptionalId(value.actorId) &&
  isOptionalText(value.actorNickname) &&
  typeof value.action === 'string' &&
  isOptionalId(value.targetId) &&
  isOptionalText(value.detail);

const isFlag = (value: unknown) => typeof value === 'boolean';

export const isServerVersion = (value: unknown): value is ServerVersion =>
  isRecord(value) &&
  typeof value.current === 'string' &&
  isFlag(value.updateCheck) &&
  isOptionalText(value.latest) &&
  isFlag(value.updateAvailable) &&
  isOptionalTime(value.checkedAt);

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

/** `result`'s list if every item passes `check`, else `unexpected`. */
function checkedList<T extends object>(
  result: RestResult<unknown>,
  check: (value: unknown) => value is T,
): RestResult<T[]> {
  if (!result.ok) {
    return result;
  }
  const list = listOf(result.value, check);
  return list ? { ok: true, value: list.map(withoutNulls) } : { ok: false, reason: 'unexpected' };
}

export async function createChannel(
  rest: RestClient,
  name: string,
  kind: 'text' | 'voice' = 'text',
): Promise<RestResult<Channel>> {
  return checked(await rest.request('POST', '/channels', { name, kind }), isChannel);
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

export async function changeRole(
  rest: RestClient,
  id: number,
  role: Role,
): Promise<RestResult<Member>> {
  return checked(await rest.request('PATCH', `/members/${id}`, { role }), isMember);
}

/** Usable invitations, newest first. */
export async function listInvitations(rest: RestClient): Promise<RestResult<Invitation[]>> {
  return checkedList(await rest.get('/invitations'), isInvitation);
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

export function revokeInvitation(rest: RestClient, id: number): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/invitations/${id}`);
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

/** A page of the audit log, newest first: the newest entries, or those before `before`. */
export async function fetchAuditLog(
  rest: RestClient,
  before?: number,
): Promise<RestResult<AuditEntry[]>> {
  const after = before === undefined ? '' : `&before=${before}`;
  return checkedList(await rest.get(`/audit-log?limit=${AUDIT_PAGE_SIZE}${after}`), isAuditEntry);
}

/** The server's version and the newest release it knows of; older servers answer 404. */
export async function fetchServerVersion(rest: RestClient): Promise<RestResult<ServerVersion>> {
  return checked(await rest.get('/server/version'), isServerVersion);
}

export const isBan = (value: unknown): value is Ban =>
  isRecord(value) &&
  isId(value.id) &&
  isId(value.memberId) &&
  typeof value.nickname === 'string' &&
  typeof value.role === 'string' &&
  isOptionalId(value.bannedBy) &&
  isOptionalText(value.bannedByNickname) &&
  isTime(value.bannedAt);

/** Removes a member; they may come back with a new invitation (chat.md §9). */
export function kickMember(rest: RestClient, id: number): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/members/${id}`);
}

/** Removes a member and bans their keys until the ban is lifted. */
export async function banMember(rest: RestClient, memberId: number): Promise<RestResult<Ban>> {
  return checked(await rest.request('POST', '/bans', { memberId }), isBan);
}

/** Every ban, newest first. */
export async function listBans(rest: RestClient): Promise<RestResult<Ban[]>> {
  return checkedList(await rest.get('/bans'), isBan);
}

export function unban(rest: RestClient, id: number): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/bans/${id}`);
}

const isServerProfile = (value: unknown): value is ServerProfile =>
  isRecord(value) && isOptionalText(value.icon);

/** Sets the server's icon to a picture `POST /avatars` stored (chat.md §8). */
export async function setServerIcon(
  rest: RestClient,
  icon: string,
): Promise<RestResult<ServerProfile>> {
  return checked(await rest.request('PATCH', '/server', { icon }), isServerProfile);
}

/** Makes `channel` the welcome channel, or with `null` leaves none (ADR 0023). */
export async function setWelcomeChannel(
  rest: RestClient,
  channel: number | null,
): Promise<RestResult<ServerProfile>> {
  return checked(
    await rest.request('PATCH', '/server', { welcomeChannelId: channel }),
    isServerProfile,
  );
}

export async function removeServerIcon(rest: RestClient): Promise<RestResult<ServerProfile>> {
  return checked(await rest.request('DELETE', '/server/icon'), isServerProfile);
}
