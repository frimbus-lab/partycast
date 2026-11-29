// Messages deleted while this device had them loaded, for the muted "Message deleted" rows
// that stand in their place. The server removes a deleted message rather than marking it
// (docs/spec/data.md, `messages`): history keeps no trace of it, and only the realtime
// `messageDeleted` says it went. So the rows last for the session, by server and channel,
// like drafts, and history loaded after a restart simply lacks the message.

import { Listeners } from '../app/listeners';

/** Where a deleted message stood: its id, which orders it, and its time, for day dividers. */
export interface DeletedMessage {
  readonly id: number;
  readonly createdAt: number;
}

/** Deleted messages remembered per channel; the oldest beyond this are forgotten. */
export const MAX_DELETED_PER_CHANNEL = 200;

const NONE: readonly DeletedMessage[] = [];

export class DeletedMessages {
  private readonly channels = new Map<string, readonly DeletedMessage[]>();
  private readonly listeners = new Listeners();

  readonly subscribe = this.listeners.add;

  /** The channel's deleted messages, ascending by id; the same array until one is added. */
  get(origin: string, channelId: number): readonly DeletedMessage[] {
    return this.channels.get(key(origin, channelId)) ?? NONE;
  }

  add(origin: string, channelId: number, message: DeletedMessage): void {
    const known = this.get(origin, channelId);
    if (known.some(({ id }) => id === message.id)) {
      return;
    }
    const next = [...known, message].sort((a, b) => a.id - b.id);
    this.channels.set(key(origin, channelId), next.slice(-MAX_DELETED_PER_CHANNEL));
    this.listeners.emit();
  }
}

/** Origins hold no spaces, so a space separates the parts. */
function key(origin: string, channelId: number): string {
  return `${origin} ${channelId}`;
}
