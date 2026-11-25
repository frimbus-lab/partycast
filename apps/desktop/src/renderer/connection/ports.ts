// The external boundaries of the connection layer, as ports: HTTP, WebSocket, time,
// randomness and the preload bridge. `browser.ts` adapts the real ones; tests pass
// doubles, so nothing here needs Electron, a network or real time.

import type { Result, ServerSession } from '../../shared/servers';

export type TimerHandle = number;

export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  setTimeout(callback: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/** `fetch`, narrowed to what the REST client uses. */
export type HttpFetch = (url: string, init: HttpRequest) => Promise<HttpResponse>;

export interface HttpRequest {
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/** What a socket reports; called at most once each for `open` and `close`. */
export interface SocketEvents {
  open(): void;
  message(text: string): void;
  /** Also called when the connection fails before opening (code 1006). */
  close(code: number): void;
}

export interface Socket {
  send(text: string): void;
  close(code: number, reason: string): void;
}

export type OpenSocket = (url: string, events: SocketEvents) => Socket;

/** The bridge call that refreshes a session: `window.partycast.servers.signIn`. */
export type SignIn = (origin: string) => Promise<Result<ServerSession>>;

/** Everything a server connection needs from outside the renderer's own code. */
export interface ConnectionPorts {
  readonly fetch: HttpFetch;
  readonly openSocket: OpenSocket;
  readonly clock: Clock;
  /** Uniform in [0, 1), for reconnect jitter. */
  readonly random: () => number;
  readonly signIn: SignIn;
}
