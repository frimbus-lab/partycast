// One connection per joined server. The app hands this the server list whenever it
// changes; servers that left are disconnected, new ones connect.

import type { ClientStatus, ServerFrame } from '@partycast/protocol';

import type { ServerSession, ServerSummary } from '../../shared/servers';
import { Listeners } from '../app/listeners';
import type { ConnectionPorts } from '../connection/ports';
import { type FrameOrigin, ServerConnection } from './server-connection';

type FrameListener = (
  connection: ServerConnection,
  frame: ServerFrame,
  origin: FrameOrigin,
) => void;

export class ServerConnections {
  private readonly connections = new Map<string, ServerConnection>();
  private presence: ClientStatus = 'online';
  private readonly frameListeners = new Listeners<Parameters<FrameListener>>();
  private readonly listeners = new Listeners();

  constructor(private readonly ports: ConnectionPorts) {}

  get(origin: string): ServerConnection | undefined {
    return this.connections.get(origin);
  }

  /** Every connection, in the order the servers were added. */
  list(): ServerConnection[] {
    return [...this.connections.values()];
  }

  /** Every frame of every connection, after it has been applied. */
  onFrame(listener: FrameListener): () => void {
    return this.frameListeners.add(listener);
  }

  /** Called when any connection's state changes, or connections come or go. */
  readonly subscribe = this.listeners.add;

  /** Connects to every server in `servers` and disconnects from the rest. */
  sync(servers: readonly ServerSummary[]): void {
    const origins = new Set(servers.map((server) => server.origin));
    for (const [origin, connection] of this.connections) {
      if (!origins.has(origin)) {
        connection.stop();
        this.connections.delete(origin);
      }
    }
    for (const server of servers) {
      this.open(server);
    }
    this.changed();
  }

  /** Connects with the session a join just returned, saving a second sign-in. */
  add(session: ServerSession): ServerConnection {
    return this.open(session.server, session);
  }

  /** Reports this device's presence to every server, now and on every new connection. */
  setPresence(status: ClientStatus): void {
    this.presence = status;
    for (const connection of this.connections.values()) {
      connection.setPresence(status);
    }
  }

  private changed(): void {
    this.listeners.emit();
  }

  stopAll(): void {
    for (const connection of this.connections.values()) {
      connection.stop();
    }
    this.connections.clear();
  }

  private open(server: ServerSummary, session?: ServerSession): ServerConnection {
    const existing = this.connections.get(server.origin);
    if (existing) {
      return existing;
    }
    const connection = new ServerConnection(server, this.ports, session);
    this.connections.set(server.origin, connection);
    connection.subscribe(() => this.changed());
    connection.onFrame((frame, origin) => this.frameListeners.emit(connection, frame, origin));
    connection.setPresence(this.presence);
    connection.start();
    return connection;
  }
}
