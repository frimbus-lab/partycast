// The inbox endpoints (chat.md §13), called by the main process on a session of its own.
// Server data is untrusted: a list is cut at the most the server may hold for one key, a
// listed message without an id is left out, and one whose sealed text is not base64url of
// at most 64 KiB is listed without it, to be deleted unread.

import { MAX_SIBLING_SEALED } from '@partycast/identity';
import { API_V1 } from '@partycast/protocol';

import type { Result } from '../../shared/servers';
import type { OnSession } from '../devices/wire';
import { isRecord } from '../linking/channel';
import { isWireInteger } from '../linking/messages';
import type { ServerNetwork } from '../servers/network';
import { success } from '../servers/result';
import { reach, serverFailure } from '../servers/sign-in';

/** At most this many messages wait for one key (chat.md §13); a longer list is cut. */
export const MAX_INBOX = 200;
/** The longest `sealed` text: base64url without padding of 64 KiB. */
export const MAX_SEALED_TEXT = Math.ceil((MAX_SIBLING_SEALED * 4) / 3);
const B64U = /^[A-Za-z0-9_-]+$/;

/** A listed message: its id, and its sealed text if it may be one (`null` if not). */
export interface Listed {
  readonly id: number;
  readonly sealed: string | null;
}

/** `POST /me/inbox`: posts `sealed` for the key `toKey`; the message's id there. */
export async function postInbox(
  network: ServerNetwork,
  request: OnSession & { readonly toKey: number; readonly sealed: string },
): Promise<Result<number>> {
  const { origin, token, toKey, sealed } = request;
  const url = `${origin}${API_V1}/me/inbox`;
  const body = { toKey, sealed };
  const response = await reach(() => network.send({ method: 'POST', url, token, body }));
  if (!response.ok) {
    return response;
  }
  const { status, body: answer } = response.value;
  const id = isRecord(answer) ? answer.id : undefined;
  return status === 201 && isWireInteger(id) ? success(id) : serverFailure(response.value);
}

/** `GET /me/inbox`: the messages waiting for this session's key, oldest first. */
export async function listInbox(
  network: ServerNetwork,
  { origin, token }: OnSession,
): Promise<Result<Listed[]>> {
  const url = `${origin}${API_V1}/me/inbox`;
  const response = await reach(() => network.send({ method: 'GET', url, token }));
  if (!response.ok) {
    return response;
  }
  const { status, body } = response.value;
  return status === 200 && Array.isArray(body)
    ? success(body.slice(0, MAX_INBOX).flatMap(decodeMessage))
    : serverFailure(response.value);
}

/** `DELETE /me/inbox/{id}`: a message this device has handled. */
export async function deleteInbox(
  network: ServerNetwork,
  request: OnSession & { readonly id: number },
): Promise<Result<null>> {
  const { origin, token, id } = request;
  const url = `${origin}${API_V1}/me/inbox/${id}`;
  const response = await reach(() => network.send({ method: 'DELETE', url, token }));
  if (!response.ok) {
    return response;
  }
  const { status } = response.value;
  return status === 204 || status === 404 ? success(null) : serverFailure(response.value);
}

/** One listed message, or none without an id. */
export function decodeMessage(value: unknown): Listed[] {
  const { id, sealed } = isRecord(value) ? value : {};
  const text = typeof sealed === 'string' && sealed.length <= MAX_SEALED_TEXT && B64U.test(sealed);
  return isWireInteger(id) ? [{ id, sealed: text ? sealed : null }] : [];
}
