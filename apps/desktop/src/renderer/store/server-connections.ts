// One connection per joined server. The app hands this the server list whenever it
// changes; servers that left are disconnected, new ones connect.

import type { ClientStatus } from '@partycast/protocol';

import type { ServerSession, ServerSummary } from '../../shared/servers';
import type { ConnectionPorts } from '../connection/ports';
import { ServerConnection } from './server-connection';

export class ServerConnections {
  private readonly connections = new Map<string, ServerConnection>();
  private presence: ClientStatus = 'online';

  constructor(private readonly ports: ConnectionPorts) {}

  get(origin: string): ServerConnection | undefined {
    return this.connections.get(origin);
  }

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
    connection.setPresence(this.presence);
    connection.start();
    return connection;
  }
}
