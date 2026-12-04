// The inbox endpoints of the fake server (chat.md §13): a sealed message for another
// current key of the same member, at most 200 waiting per key, listed oldest first to
// the recipient's sessions only and deleted by it. Tests reach in to replay, reorder,
// inject or withhold messages, as a hostile server could.

import type { InboxMessage } from '@partycast/protocol';

import type { ApiRequest, JsonResponse } from '../servers/network';
import { apiError, type FakeDevices } from './fake-devices';

const json = (status: number, body: unknown): JsonResponse => ({ status, body });

export class FakeInbox {
  /** Waiting messages by recipient key id; tests may change them. */
  readonly waiting = new Map<number, InboxMessage[]>();
  /** Every message ever posted, in order, as a hostile server would keep them. */
  readonly posted: (InboxMessage & { readonly toKey: number })[] = [];
  /** Whether DELETE is refused, as a server that will not forget would. */
  refuseDeletes = false;
  private nextId = 1;

  constructor(private readonly devices: FakeDevices) {}

  /** Answers an inbox request, or `undefined` for another path. */
  answer(request: ApiRequest, path: string): JsonResponse | undefined {
    const match = /^\/api\/v1\/me\/inbox(?:\/(\d+))?$/.exec(path);
    if (!match) {
      return undefined;
    }
    const own = this.devices.session(request.token);
    if (!own) {
      return apiError(401, 'unauthorized');
    }
    const id = match[1] === undefined ? undefined : Number(match[1]);
    if (request.method === 'POST' && id === undefined) {
      return this.post(own, request.body as { toKey: number; sealed: string });
    }
    if (request.method === 'GET' && id === undefined) {
      return json(200, this.waiting.get(own.id) ?? []);
    }
    return request.method === 'DELETE' && id !== undefined
      ? this.remove(own.id, id)
      : apiError(404, 'not_found');
  }

  /** Puts `message` in `toKey`'s inbox as if posted, e.g. a replay or garbage. */
  inject(toKey: number, message: Partial<InboxMessage> & { readonly sealed: string }): void {
    const list = this.waiting.get(toKey) ?? [];
    const full = { id: this.nextId++, fromKey: 0, createdAt: 0, ...message };
    this.waiting.set(toKey, [...list, full]);
  }

  private post(
    own: { id: number; member: number },
    { toKey, sealed }: { toKey: number; sealed: string },
  ): JsonResponse {
    if (toKey === own.id || this.devices.memberOfId(toKey) !== own.member) {
      return apiError(404, 'not_found');
    }
    const list = this.waiting.get(toKey) ?? [];
    if (list.length >= 200) {
      return apiError(409, 'inbox_full');
    }
    const message = { id: this.nextId++, fromKey: own.id, sealed, createdAt: 0 };
    this.waiting.set(toKey, [...list, message]);
    this.posted.push({ ...message, toKey });
    return json(201, { id: message.id });
  }

  private remove(key: number, id: number): JsonResponse {
    const list = this.waiting.get(key) ?? [];
    if (this.refuseDeletes) {
      return apiError(500, 'internal');
    }
    if (!list.some((m) => m.id === id)) {
      return apiError(404, 'not_found');
    }
    this.waiting.set(
      key,
      list.filter((m) => m.id !== id),
    );
    return json(204, undefined);
  }
}
