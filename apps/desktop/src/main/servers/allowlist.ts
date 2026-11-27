// The network allowlist of ADR 0008: the app's own origins, every joined server, and the
// LiveKit URL each joined server gives for voice (media URLs of joined servers).

import { isRequestAllowed } from '../policy';

/** The origin of a server's realtime WebSocket: `https`→`wss`, `http`→`ws`. */
export function realtimeOrigin(origin: string): string {
  return origin.replace(/^http/, 'ws');
}

/**
 * The origins LiveKit's client reaches at `url`: signaling over WebSocket and its HTTP
 * checks, whichever scheme the URL names.
 */
export function mediaOrigins(url: string): readonly string[] {
  const http = new URL(url).origin.replace(/^ws/, 'http');
  return [http, realtimeOrigin(http)];
}

/** Origins the renderer may reach. Servers are added as the user joins them. */
export class NetworkAllowlist {
  private readonly origins: Set<string>;
  /** Each joined server's LiveKit origins. Servers may share one LiveKit. */
  private readonly media = new Map<string, readonly string[]>();
  private allowed: ReadonlySet<string>;

  constructor(appOrigins: Iterable<string>) {
    this.origins = new Set(appOrigins);
    this.allowed = this.origins;
  }

  /** Allows a joined server's HTTP API and realtime WebSocket. */
  addServer(origin: string): void {
    this.origins.add(origin);
    this.origins.add(realtimeOrigin(origin));
    this.refresh();
  }

  /** Withdraws what `addServer` and `setMedia` allowed, when the user forgets a server. */
  removeServer(origin: string): void {
    this.origins.delete(origin);
    this.origins.delete(realtimeOrigin(origin));
    this.media.delete(origin);
    this.refresh();
  }

  /** Allows the LiveKit URL a joined server gives, replacing the one it gave before. */
  setMedia(origin: string, livekitUrl: string | undefined): void {
    if (livekitUrl) {
      this.media.set(origin, mediaOrigins(livekitUrl));
    } else {
      this.media.delete(origin);
    }
    this.refresh();
  }

  allows(url: string): boolean {
    return isRequestAllowed(url, this.allowed);
  }

  private refresh(): void {
    this.allowed = new Set([...this.origins, ...[...this.media.values()].flat()]);
  }
}
