// The external boundaries of the connection layer, as ports: HTTP, WebSocket, time,
// randomness and the preload bridge. `browser.ts` adapts the real ones; tests pass
// doubles, so nothing here needs Electron, a network or real time.

import type { Result, ServerProbe, ServerSession } from '../../shared/servers';
import type { Wake } from './realtime-status';

export type TimerHandle = number;

export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Milliseconds on a clock that never jumps, for measuring intervals; `now` if absent. */
  monotonic?(): number;
  setTimeout(callback: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/** `fetch`, narrowed to what the REST client uses. */
export type HttpFetch = (url: string, init: HttpRequest) => Promise<HttpResponse>;

export interface HttpRequest {
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  /** JSON text, or raw bytes such as a picture. */
  readonly body?: string | Blob;
  /** Aborts the request, e.g. on a timeout. */
  readonly signal?: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
  /** The body as bytes, for pictures; `fetch` has it, test doubles may not. */
  blob?(): Promise<Blob>;
  /** The body as it arrives, so a reader can stop past a limit; `fetch` has it. */
  readonly body?: ReadableStream<Uint8Array> | null;
}

/**
 * Sends a request body and reports how many bytes went out, which `fetch` cannot:
 * XMLHttpRequest in the app (`upload.ts`).
 */
export type UploadPort = (
  url: string,
  init: HttpRequest & { readonly onProgress: (sent: number) => void },
) => Promise<HttpResponse>;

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

/** The bridge call that asks why a server does not answer: `window.partycast.servers.probe`. */
export type Probe = (origin: string) => Promise<Result<ServerProbe>>;

/** What the system says about the network: `navigator.onLine`, its events, focus and wake. */
export interface NetworkSignals {
  /** False only when the system knows it has no network; true can still mean a dead link. */
  online(): boolean;
  /** Calls `listener` with each sign that the network may have changed. */
  onWake(listener: (reason: Wake) => void): () => void;
}

/** Everything a server connection needs from outside the renderer's own code. */
export interface ConnectionPorts {
  readonly fetch: HttpFetch;
  /** Uploads with progress; without it, uploads go through `fetch`. */
  readonly upload?: UploadPort;
  readonly openSocket: OpenSocket;
  readonly clock: Clock;
  /** Uniform in [0, 1), for reconnect jitter. */
  readonly random: () => number;
  readonly signIn: SignIn;
  readonly probe: Probe;
  readonly network: NetworkSignals;
}
