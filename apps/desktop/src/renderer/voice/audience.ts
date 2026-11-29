// Who watches the member's screen share (voice.md §7, ADR 0020): viewers tell each sharer
// with LiveKit data messages whether they watch its share, each message the whole answer,
// so a lost or late message is repaired by the next. A sharer keeps each viewer's latest
// set, and forgets a viewer who leaves. Advisory: a client can say what it likes about
// itself, and only about itself.

import { MAX_WATCHED } from './videos';

export const AUDIENCE_TOPIC = 'partycast.audience.v1';

export type AudienceMessage =
  /** The receiver's identity if the sender watches its screen share now; else none. */
  | { readonly type: 'watch-state'; readonly watching: readonly string[] }
  /** Asks for the receiver's `watch-state`. */
  | { readonly type: 'sync-request' };

const MAX_IDENTITY = 128;

export function encodeAudience(message: AudienceMessage): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify({ v: 1, ...message }));
}

/** The longest payload read: a message of the spec's shape is far shorter. */
export const MAX_AUDIENCE_PAYLOAD = 1024;

/** The message `payload` holds, or `undefined` for anything else, or too long to read. */
export function decodeAudience(payload: Uint8Array): AudienceMessage | undefined {
  if (payload.byteLength > MAX_AUDIENCE_PAYLOAD) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(payload));
    if (typeof value !== 'object' || value === null || Reflect.get(value, 'v') !== 1) {
      return undefined;
    }
    const type: unknown = Reflect.get(value, 'type');
    if (type === 'sync-request') {
      return { type: 'sync-request' };
    }
    const watching =
      type === 'watch-state' ? identities(Reflect.get(value, 'watching')) : undefined;
    return watching ? { type: 'watch-state', watching } : undefined;
  } catch {
    return undefined;
  }
}

function identities(value: unknown): string[] | undefined {
  const fits =
    Array.isArray(value) &&
    value.length <= MAX_WATCHED &&
    value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= MAX_IDENTITY);
  return fits ? [...new Set(value as string[])] : undefined;
}

/** What each viewer last said it watches, for the sharer. */
export class AudienceBook {
  private readonly viewers = new Map<string, ReadonlySet<string>>();

  record(viewer: string, watching: readonly string[]): void {
    this.viewers.set(viewer, new Set(watching));
  }

  forget(viewer: string): void {
    this.viewers.delete(viewer);
  }

  clear(): void {
    this.viewers.clear();
  }

  /** The viewers who say they watch `sharer`'s screen share. */
  watching(sharer: string): string[] {
    return [...this.viewers].filter(([, watched]) => watched.has(sharer)).map(([id]) => id);
  }
}
