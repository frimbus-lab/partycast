// The endpoints that change a message (docs/spec/chat.md §2): edits, deletions and
// reactions. The server is authoritative; the views apply each change at once and
// reconcile it with the answer and the realtime events (`optimistic.ts`).

import type { EditMessage, Message } from '@partycast/protocol';

import type { RestClient, RestResult } from '../../connection/rest';
import { isMessage, normalizeMessage } from '../api';

export async function editMessage(
  rest: RestClient,
  id: number,
  content: string,
): Promise<RestResult<Message>> {
  const body: EditMessage = { content };
  const result = await rest.request<unknown>('PATCH', `/messages/${id}`, body);
  if (!result.ok) {
    return result;
  }
  return isMessage(result.value)
    ? { ok: true, value: normalizeMessage(result.value) }
    : { ok: false, reason: 'unexpected' };
}

export function deleteMessage(rest: RestClient, id: number): Promise<RestResult<null>> {
  return rest.request<null>('DELETE', `/messages/${id}`);
}

/** Adds or removes the member's `emoji` reaction; the emoji is percent-encoded in the path. */
export function setReaction(
  rest: RestClient,
  id: number,
  emoji: string,
  add: boolean,
): Promise<RestResult<null>> {
  const path = `/messages/${id}/reactions/${encodeURIComponent(emoji)}`;
  return rest.request<null>(add ? 'PUT' : 'DELETE', path);
}
