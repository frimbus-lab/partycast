// The recovery link endpoints (chat.md §11, §12): a member's devices as a moderator sees
// them, and creating, listing and revoking recovery links. Server data is untrusted, so
// every answer is shape-checked, and a created link is shown only if it names this server
// with its pinned fingerprint.

import type { Device, EnrolledVia, RecoveryLinkInfo } from '@partycast/protocol';

import type { ServerSummary } from '../../shared/servers';
import { isOptionalTime, isTime } from '../chat/api';
import type { RestClient, RestResult } from '../connection/rest';
import { isId, isOptionalId, isRecord, listOf } from '../store/snapshot';

/** Seconds in an hour, a day and a week: the lifetimes an admin chooses from. */
export const HOUR = 3600;
export const DAY = 24 * HOUR;
export const LIFETIMES = [HOUR, DAY, 3 * DAY, 7 * DAY] as const;
export type Lifetime = (typeof LIFETIMES)[number];

export interface RecoveryLinkRequest {
  readonly expiresIn: Lifetime;
  readonly signOutDevices: boolean;
}

/** A new recovery link: its web link, `undefined` when the server's did not check out. */
export interface CreatedRecoveryLink {
  readonly link: string | undefined;
  readonly expiresAt: number;
  readonly signOutDevices: boolean;
}

export const isRecoveryLinkInfo = (value: unknown): value is RecoveryLinkInfo =>
  isRecord(value) &&
  isId(value.id) &&
  isId(value.memberId) &&
  isOptionalId(value.createdBy) &&
  isTime(value.createdAt) &&
  isTime(value.expiresAt) &&
  typeof value.signOutDevices === 'boolean';

/** The fields a moderator's list of devices needs; others are ignored. */
const isDevice = (value: unknown): value is Device =>
  isRecord(value) &&
  isId(value.id) &&
  (value.label === undefined || value.label === null || typeof value.label === 'string') &&
  typeof value.enrolledVia === 'string' &&
  typeof value.addedAt === 'number' &&
  isOptionalTime(value.lastSeenAt);

const ENROLLED_VIA: ReadonlySet<string> = new Set<EnrolledVia>([
  'join',
  'device',
  'recoveryLink',
  'recoveryPhrase',
  'unknown',
]);

/** `device` with an `enrolledVia` a newer server adds read as `unknown` (an open enum). */
const knownVia = (device: Device): Device =>
  ENROLLED_VIA.has(device.enrolledVia) ? device : { ...device, enrolledVia: 'unknown' };

/** `value` without the `null` a newer server may send for an absent field. */
function withoutNulls<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== null)) as T;
}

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

/** `member`'s devices, oldest first, for when each was last active. */
export async function listMemberDevices(
  rest: RestClient,
  member: number,
): Promise<RestResult<Device[]>> {
  const devices = checkedList(await rest.get(`/members/${member}/devices`), isDevice);
  return devices.ok ? { ok: true, value: devices.value.map(knownVia) } : devices;
}

/** The recovery links that can still be used, newest first. */
export async function listRecoveryLinks(rest: RestClient): Promise<RestResult<RecoveryLinkInfo[]>> {
  return checkedList(await rest.get('/recovery-links'), isRecoveryLinkInfo);
}

export function revokeRecoveryLink(rest: RestClient, id: number): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/recovery-links/${id}`);
}

/**
 * Creates a recovery link for `member`. Once the server accepted, the link exists (and
 * replaced the member's earlier one), so an answer whose link does not check out still
 * succeeds, with no link to show.
 */
export async function createRecoveryLink(
  rest: RestClient,
  target: {
    readonly server: Pick<ServerSummary, 'origin' | 'fingerprint'>;
    readonly member: number;
  },
  request: RecoveryLinkRequest,
): Promise<RestResult<CreatedRecoveryLink>> {
  const result = await rest.request<unknown>(
    'POST',
    `/members/${target.member}/recovery-links`,
    request,
  );
  if (!result.ok) {
    return result;
  }
  const created = isRecord(result.value) ? result.value : {};
  const link =
    typeof created.link === 'string' ? recoveryLink(target.server, created.link) : undefined;
  const expiresAt = isTime(created.expiresAt) ? created.expiresAt : 0;
  return { ok: true, value: { link, expiresAt, signOutDevices: request.signOutDevices } };
}

/** A recovery link's code: `b32l` of 16 bytes (identity §13), in either letter case. */
const CODE = /^[a-z2-7]{25}[aeimquy4]$/i;

/**
 * The recovery link `<origin>/r/<code>#<fingerprint>` for the code in the server's `link`,
 * or `undefined` unless that link names this server's origin and pinned fingerprint
 * around a well-formed code.
 */
export function recoveryLink(
  server: Pick<ServerSummary, 'origin' | 'fingerprint'>,
  link: string,
): string | undefined {
  const prefix = `${server.origin}/r/`;
  const suffix = `#${server.fingerprint}`;
  if (!link.startsWith(prefix) || !link.endsWith(suffix)) {
    return undefined;
  }
  const code = link.slice(prefix.length, link.length - suffix.length);
  return CODE.test(code) ? `${prefix}${code.toLowerCase()}${suffix}` : undefined;
}
