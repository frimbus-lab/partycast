// The chat endpoints of one server (docs/spec/chat.md §2, §3): history pages, sending and
// marking read. Server data is untrusted, so every message is shape-checked for the
// fields the views read before it reaches them; `null` optionals become absent.

import type { Attachment, Message, SendMessage } from '@partycast/protocol';

import { sanitizeFileName } from '../../shared/file-name';

import type { RestClient, RestResult } from '../connection/rest';
import { isId, isOptionalId, isRecord, listOf } from '../store/snapshot';
import { MAX_MESSAGE_LENGTH } from './composer/message-rules';

/** Messages per history page: the server's default and the size of every request. */
export const PAGE_SIZE = 50;

/** Which page of history: the newest, or relative to a message. */
export type PageRequest =
  | { readonly kind: 'latest' }
  | { readonly kind: 'before' | 'after' | 'around'; readonly id: number };

const isReaction = (value: unknown) =>
  isRecord(value) &&
  typeof value.emoji === 'string' &&
  Array.isArray(value.memberIds) &&
  value.memberIds.every(isId);

/** The Unix seconds a JavaScript date can hold; beyond them, formatting a time throws. */
const MAX_UNIX_SECONDS = 8_640_000_000_000;

export const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_UNIX_SECONDS;

export const isOptionalTime = (value: unknown) =>
  value === undefined || value === null || isTime(value);

/** Most files a message carries that a client shows; servers allow at most 20. */
export const MAX_SHOWN_ATTACHMENTS = 20;

const isSize = (value: unknown) => value === undefined || value === null || isId(value);

export const isAttachment = (value: unknown): value is Attachment =>
  isRecord(value) &&
  isId(value.id) &&
  typeof value.name === 'string' &&
  typeof value.mediaType === 'string' &&
  Number.isSafeInteger(value.size) &&
  (value.size as number) >= 0 &&
  isSize(value.width) &&
  isSize(value.height);

/** A message's files as the views read them: well formed, named safely, a bounded few. */
function cleanAttachments(value: unknown): Attachment[] {
  const list = Array.isArray(value) ? value.filter(isAttachment) : [];
  return list.slice(0, MAX_SHOWN_ATTACHMENTS).map((attachment) => {
    const fields = Object.entries(attachment).filter(([, field]) => field !== null);
    const clean = Object.fromEntries(fields) as Attachment;
    return { ...clean, name: sanitizeFileName(clean.name) };
  });
}

export const isMessage = (value: unknown): value is Message =>
  isRecord(value) &&
  isId(value.id) &&
  isId(value.channelId) &&
  isOptionalId(value.authorId) &&
  isOptionalId(value.replyTo) &&
  typeof value.content === 'string' &&
  Array.isArray(value.mentions) &&
  value.mentions.every(isId) &&
  Array.isArray(value.reactions) &&
  value.reactions.every(isReaction) &&
  isTime(value.createdAt) &&
  isOptionalTime(value.editedAt) &&
  (value.silent === undefined || value.silent === null || typeof value.silent === 'boolean');

/**
 * `message` without the `null` a newer server may send for an absent field, with
 * content no longer than a message may be (chat.md §3), so a server breaking the rule
 * cannot make the view parse and lay out arbitrarily much text, and with only
 * well-formed attachments, their names sanitized (chat.md §10).
 */
export function normalizeMessage(message: Message): Message {
  const fields = Object.entries(message).filter(([, value]) => value !== null);
  const normalized = Object.fromEntries(fields) as Message;
  // Characters are at most two UTF-16 units, so a short string needs no counting.
  if (normalized.content.length > MAX_MESSAGE_LENGTH) {
    normalized.content = [...normalized.content].slice(0, MAX_MESSAGE_LENGTH).join('');
  }
  const attachments = cleanAttachments(message.attachments);
  if (attachments.length > 0) {
    normalized.attachments = attachments;
  } else {
    delete normalized.attachments;
  }
  return normalized;
}

export function pagePath(channelId: number, request: PageRequest): string {
  const base = `/channels/${channelId}/messages?limit=${PAGE_SIZE}`;
  return request.kind === 'latest' ? base : `${base}&${request.kind}=${request.id}`;
}

/** A page of history, oldest first. A malformed page is `unexpected`. */
export async function fetchPage(
  rest: RestClient,
  channelId: number,
  request: PageRequest,
): Promise<RestResult<Message[]>> {
  const result = await rest.get<unknown>(pagePath(channelId, request));
  if (!result.ok) {
    return result;
  }
  const page = listOf(result.value, isMessage);
  return page
    ? { ok: true, value: page.map(normalizeMessage).sort((a, b) => a.id - b.id) }
    : { ok: false, reason: 'unexpected' };
}

/** One message by id, through `around` with a page of one; `not_found` once deleted. */
export async function fetchMessage(
  rest: RestClient,
  channelId: number,
  id: number,
): Promise<RestResult<Message>> {
  const result = await rest.get<unknown>(`/channels/${channelId}/messages?around=${id}&limit=1`);
  if (!result.ok) {
    return result;
  }
  const [message] = listOf(result.value, isMessage) ?? [];
  return message?.id === id
    ? { ok: true, value: normalizeMessage(message) }
    : { ok: false, reason: 'unexpected' };
}

/**
 * A message that has had no answer for this long goes back in the queue, so one hung
 * request cannot hold up its channel.
 */
export const SEND_TIMEOUT_MS = 15_000;

export async function sendMessage(
  rest: RestClient,
  channelId: number,
  body: SendMessage,
): Promise<RestResult<Message>> {
  const path = `/channels/${channelId}/messages`;
  const result = await rest.request<unknown>('POST', path, body, { timeoutMs: SEND_TIMEOUT_MS });
  if (!result.ok) {
    return result;
  }
  return isMessage(result.value)
    ? { ok: true, value: normalizeMessage(result.value) }
    : { ok: false, reason: 'unexpected' };
}

export function markRead(
  rest: RestClient,
  channelId: number,
  messageId: number,
): Promise<RestResult<null>> {
  return rest.request<null>('PUT', `/channels/${channelId}/read`, { messageId });
}
