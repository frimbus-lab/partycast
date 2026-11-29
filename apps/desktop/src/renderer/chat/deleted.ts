// Messages deleted while this device had them loaded, for the muted "Message deleted" rows
// that stand in their place. The server removes a deleted message rather than marking it
// (docs/spec/data.md, `messages`): history keeps no trace of it, and only the realtime
// `messageDeleted` says it went. So the rows last for the session, by server and channel,
// like drafts, and history loaded after a restart simply lacks the message. A channel's
// are forgotten when it is deleted, and a server's when it is left.

import { Listeners } from '../app/listeners';
import type { ServerConnections } from '../store/server-connections';

/** Where a deleted message stood: its id, which orders it, and its time, for day dividers. */
export interface DeletedMessage {
  readonly id: number;
  readonly createdAt: number;
}

/** Deleted messages remembered per channel; the oldest beyond this are forgotten. */
export const MAX_DELETED_PER_CHANNEL = 200;

const NONE: readonly DeletedMessage[] = [];

/** What `follow` needs of the connections: their frames, and which servers are joined. */
export type JoinedServers = Pick<ServerConnections, 'onFrame' | 'subscribe' | 'list'>;

export class DeletedMessages {
  /** By origin, then channel id. */
  private readonly servers = new Map<string, Map<number, readonly DeletedMessage[]>>();
  private readonly listeners = new Listeners();

  readonly subscribe = this.listeners.add;

  /** The channel's deleted messages, ascending by id; the same array until one is added. */
  get(origin: string, channelId: number): readonly DeletedMessage[] {
    return this.servers.get(origin)?.get(channelId) ?? NONE;
  }

  add(origin: string, channelId: number, message: DeletedMessage): void {
    const known = this.get(origin, channelId);
    if (known.some(({ id }) => id === message.id)) {
      return;
    }
    const next = [...known, message].sort((a, b) => a.id - b.id);
    const channels = this.servers.get(origin) ?? new Map();
    channels.set(channelId, next.slice(-MAX_DELETED_PER_CHANNEL));
    this.servers.set(origin, channels);
    this.listeners.emit();
  }

  /** Forgets each channel once it is deleted, and each server once it is left. */
  follow(connections: JoinedServers): () => void {
    const stopFrames = connections.onFrame((connection, frame) => {
      const channels = this.servers.get(connection.server.origin);
      if (frame.type === 'channelDeleted' && channels?.delete(frame.channelId)) {
        this.listeners.emit();
      }
    });
    const stopServers = connections.subscribe(() => {
      const joined = new Set(connections.list().map(({ server }) => server.origin));
      const left = [...this.servers.keys()].filter((origin) => !joined.has(origin));
      for (const origin of left) {
        this.servers.delete(origin);
      }
      if (left.length > 0) {
        this.listeners.emit();
      }
    });
    return () => {
      stopFrames();
      stopServers();
    };
  }
}
