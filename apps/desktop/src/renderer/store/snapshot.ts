// The HTTP snapshot of a server: members, channels and read states. Server data is
// untrusted, so each list is shape-checked for the fields the client reads before it
// reaches the store. A list that does not match throws `MalformedResponse`: retrying
// would get the same data, so the connection stops with `unexpected`.

import type {
  AttachmentLimits,
  Channel,
  Member,
  ReadState,
  ServerProfile,
} from '@partycast/protocol';

import { isDigest } from '../../shared/profile';
import type { RestClient, RestResult } from '../connection/rest';
import type { Counts, Snapshot } from './server-state';

type Fields = Readonly<Record<string, unknown>>;

export const isId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;
export const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
export const isOptionalId = (value: unknown) =>
  value === undefined || value === null || isId(value);
export const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null;

export const isMember = (value: unknown): value is Member =>
  isRecord(value) &&
  isId(value.id) &&
  typeof value.nickname === 'string' &&
  typeof value.role === 'string' &&
  Number.isFinite(value.joinedAt);

/** `member` without an `avatar` that is not a picture digest, which shows initials instead. */
export function cleanMember(member: Member): Member {
  if (member.avatar === undefined || isDigest(member.avatar)) {
    return member;
  }
  const { avatar: _, ...rest } = member;
  return rest;
}

/**
 * The server's profile with only what this client shows: an icon that is a digest, and
 * a welcome channel that is an id.
 */
export function cleanServer(value: unknown): ServerProfile {
  const { icon, welcomeChannelId, attachments } = isRecord(value) ? value : {};
  const limits = cleanLimits(attachments);
  return {
    ...(typeof icon === 'string' && isDigest(icon) ? { icon } : {}),
    ...(isId(welcomeChannelId) ? { welcomeChannelId } : {}),
    ...(limits ? { attachments: limits } : {}),
  };
}

/** The attachment limits a server reports (chat.md §10), if they make sense. */
function cleanLimits(value: unknown): AttachmentLimits | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { maxFileSize, maxFilesPerMessage } = value;
  return isCount(maxFileSize) && isId(maxFilesPerMessage)
    ? { maxFileSize: maxFileSize as number, maxFilesPerMessage }
    : undefined;
}

export const isChannel = (value: unknown): value is Channel =>
  isRecord(value) &&
  isId(value.id) &&
  typeof value.name === 'string' &&
  typeof value.kind === 'string' &&
  Number.isFinite(value.position) &&
  isOptionalId(value.lastMessageId);

export const isReadState = (value: unknown): value is ReadState =>
  isRecord(value) &&
  isId(value.channelId) &&
  isCount(value.mentions) &&
  isOptionalId(value.lastReadId);

export class MalformedResponse extends Error {}

/** `value` as a list of `T`, or `undefined` unless it is an array of them all. */
export function listOf<T>(value: unknown, check: (item: unknown) => item is T): T[] | undefined {
  return Array.isArray(value) && value.every(check) ? value : undefined;
}

export async function fetchSnapshot(rest: RestClient): Promise<RestResult<Snapshot>> {
  const [members, counts] = await Promise.all([
    checked(rest.get<unknown>('/members'), isMember),
    fetchCounts(rest),
  ]);
  if (!members.ok) {
    return members;
  }
  return counts.ok ? { ok: true, value: { members: members.value, ...counts.value } } : counts;
}

/** The server's profile; `undefined` from a server that predates it (`404`). */
export async function fetchServerProfile(
  rest: RestClient,
): Promise<RestResult<ServerProfile | undefined>> {
  const result = await rest.get<unknown>('/server');
  if (result.ok) {
    return { ok: true, value: cleanServer(result.value) };
  }
  return result.reason === 'not_found' ? { ok: true, value: undefined } : result;
}

/** Channels and read states: what unread and mention badges are counted from. */
export async function fetchCounts(rest: RestClient): Promise<RestResult<Counts>> {
  const [channels, readStates] = await Promise.all([
    checked(rest.get<unknown>('/channels'), isChannel),
    checked(rest.get<unknown>('/read-states'), isReadState),
  ]);
  if (!channels.ok) {
    return channels;
  }
  if (!readStates.ok) {
    return readStates;
  }
  return { ok: true, value: { channels: channels.value, readStates: readStates.value } };
}

async function checked<T>(
  request: Promise<RestResult<unknown>>,
  check: (item: unknown) => item is T,
): Promise<RestResult<T[]>> {
  const result = await request;
  if (!result.ok) {
    return result;
  }
  const list = listOf(result.value, check);
  if (!list) {
    throw new MalformedResponse(
      `The server sent a malformed ${check.name.replace(/^is/, '')} list`,
    );
  }
  return { ok: true, value: list };
}
