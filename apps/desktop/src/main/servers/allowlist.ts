// The network allowlist of ADR 0008: the app's own origins plus every joined server.

import { isRequestAllowed } from '../policy';

/** The origin of a server's realtime WebSocket: `https`→`wss`, `http`→`ws`. */
export function realtimeOrigin(origin: string): string {
  return origin.replace(/^http/, 'ws');
}

/** Origins the renderer may reach. Servers are added as the user joins them. */
export class NetworkAllowlist {
  private readonly origins: Set<string>;

  constructor(appOrigins: Iterable<string>) {
    this.origins = new Set(appOrigins);
  }

  /** Allows a joined server's HTTP API and realtime WebSocket. */
  addServer(origin: string): void {
    this.origins.add(origin);
    this.origins.add(realtimeOrigin(origin));
  }

  /** Withdraws what `addServer` allowed, when the user forgets a server. */
  removeServer(origin: string): void {
    this.origins.delete(origin);
    this.origins.delete(realtimeOrigin(origin));
  }

  allows(url: string): boolean {
    return isRequestAllowed(url, this.origins);
  }
}
