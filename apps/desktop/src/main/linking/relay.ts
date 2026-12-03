// The client of a pairing relay (joining §6): one connection to `/api/v1/pairing/{slot}`
// as host or guest. It sends the first frame, then turns the relay's frames into an
// ordered stream of events, and every way the connection can end into one `LinkingEnd`.
// Frames that arrived before an `end` are read before the end is reported, since a device
// may send its last frame and leave at once. The limits of joining §6 hold for what is
// received as well as for what is sent. Nothing a frame carries is ever logged.

import { PAIRING_CLOSE, type PairingEnd, type PairingFrame } from '@partycast/protocol';

import type { LinkingEnd } from '../../shared/device-linking';
import type { ConnectRelay, RelaySocket } from './relay-socket';

/** Joining §6: per direction, frames and bytes per frame; both directions, bytes in all. */
export const RELAY_LIMITS = {
  frameBytes: 256 * 1024,
  framesPerDirection: 64,
  totalBytes: 2 * 1024 * 1024,
} as const;

/** The longest text message read: a full frame's base64url in its envelope. */
const MAX_TEXT = Math.ceil((RELAY_LIMITS.frameBytes * 4) / 3) + 64;
const B64U = /^[A-Za-z0-9_-]*$/;

/** A pairing that ended; `reason` is what the person is told. */
export class PairingEnded extends Error {
  constructor(readonly reason: LinkingEnd) {
    super(`The pairing ended: ${reason}`);
    this.name = 'PairingEnded';
  }
}

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type RelayEvent = { readonly kind: 'peer' } | { readonly kind: 'data'; bytes: Uint8Array };

export interface RelayOptions {
  readonly connect: ConnectRelay;
  /** The relay's WebSocket URL for the slot. */
  readonly url: string;
  /** The first frame: `host` with a token, or `guest`. */
  readonly hello: Extract<PairingFrame, { type: 'host' | 'guest' }>;
  readonly timers: Timers;
  /** How long the client waits in all; the relay ends the slot itself before this. */
  readonly lifetimeMs: number;
  /** Aborting ends the pairing as `cancelled`. */
  readonly signal: AbortSignal;
}

interface Waiter {
  resolve(event: RelayEvent): void;
  reject(error: PairingEnded): void;
}

const RELAY_ENDS: Readonly<Record<PairingEnd, LinkingEnd>> = {
  expired: 'expired',
  peerLeft: 'peerLeft',
  tooLarge: 'tooLarge',
};

const REFUSALS: readonly number[] = Object.values(PAIRING_CLOSE);

export class RelayClient {
  /** Resolves with the reason as soon as the pairing ends, before queued frames are read. */
  readonly ended: Promise<LinkingEnd>;
  #socket: RelaySocket | undefined;
  readonly #queue: RelayEvent[] = [];
  readonly #outbox: string[] = [];
  readonly #counts = { sent: 0, received: 0, bytes: 0 };
  #resolveEnded!: (reason: LinkingEnd) => void;
  #waiter: Waiter | undefined;
  #end: LinkingEnd | undefined;
  #opened = false;
  #timer: unknown;

  constructor(private readonly options: RelayOptions) {
    this.ended = new Promise((resolve) => {
      this.#resolveEnded = resolve;
    });
    this.#timer = options.timers.setTimeout(() => this.#finish('expired'), options.lifetimeMs);
    options.signal.addEventListener('abort', () => this.#finish('cancelled'), { once: true });
    this.#socket = options.connect(options.url, {
      open: () => this.#open(),
      text: (text) => this.#text(text),
      binary: () => this.#finish('malformed'),
      closed: (code) => this.#closed(code),
    });
    this.#outbox.push(JSON.stringify(options.hello));
    if (options.signal.aborted) {
      this.#finish('cancelled');
    }
    if (this.#end) {
      this.#socket.close();
    }
  }

  /** The next event; rejects with `PairingEnded` once the queue is empty and it ended. */
  next(): Promise<RelayEvent> {
    const event = this.#queue.shift();
    if (event) {
      return Promise.resolve(event);
    }
    if (this.#end) {
      return Promise.reject(new PairingEnded(this.#end));
    }
    return new Promise((resolve, reject) => {
      this.#waiter = { resolve, reject };
    });
  }

  /** Sends `bytes` as one `data` frame; throws `PairingEnded` past a limit or once ended. */
  send(bytes: Uint8Array): void {
    if (this.#end) {
      throw new PairingEnded(this.#end);
    }
    if (!this.#count('sent', bytes.length)) {
      this.#finish('tooLarge');
      throw new PairingEnded('tooLarge');
    }
    const frame: PairingFrame = { type: 'data', data: Buffer.from(bytes).toString('base64url') };
    this.#write(JSON.stringify(frame));
  }

  /** Leaves the slot; the other side receives `end` with `peerLeft` after what was sent. */
  close(): void {
    this.#finish('cancelled');
  }

  #open(): void {
    this.#opened = true;
    for (const text of this.#outbox.splice(0)) {
      this.#socket?.send(text);
    }
  }

  #write(text: string): void {
    if (this.#opened) {
      this.#socket?.send(text);
    } else {
      this.#outbox.push(text);
    }
  }

  #text(text: string): void {
    if (this.#end) {
      return;
    }
    const frame = text.length <= MAX_TEXT ? parseFrame(text) : 'tooLarge';
    if (frame === 'tooLarge' || frame === undefined) {
      this.#finish(frame ?? 'malformed');
    } else if (frame.type === 'peer') {
      this.#push({ kind: 'peer' });
    } else if (frame.type === 'data') {
      this.#data(frame.data);
    } else if (frame.type === 'end') {
      this.#finish(Object.hasOwn(RELAY_ENDS, frame.reason) ? RELAY_ENDS[frame.reason] : 'refused');
    }
  }

  #data(data: string): void {
    const bytes = decodeBase64url(data);
    if (!bytes) {
      this.#finish('malformed');
    } else if (!this.#count('received', bytes.length)) {
      this.#finish('tooLarge');
    } else {
      this.#push({ kind: 'data', bytes });
    }
  }

  /** Counts a frame of `size` bytes in `direction`; false if it goes over a limit. */
  #count(direction: 'sent' | 'received', size: number): boolean {
    const counts = this.#counts;
    counts[direction] += 1;
    counts.bytes += size;
    return (
      size <= RELAY_LIMITS.frameBytes &&
      counts[direction] <= RELAY_LIMITS.framesPerDirection &&
      counts.bytes <= RELAY_LIMITS.totalBytes
    );
  }

  #push(event: RelayEvent): void {
    const waiter = this.#waiter;
    this.#waiter = undefined;
    if (waiter) {
      waiter.resolve(event);
    } else {
      this.#queue.push(event);
    }
  }

  #closed(code: number): void {
    if (!this.#opened || REFUSALS.includes(code)) {
      this.#finish('refused');
    } else {
      this.#finish('unreachable');
    }
  }

  #finish(reason: LinkingEnd): void {
    if (this.#end) {
      return;
    }
    this.#end = reason;
    this.options.timers.clearTimeout(this.#timer);
    this.#socket?.close();
    this.#resolveEnded(reason);
    const waiter = this.#waiter;
    this.#waiter = undefined;
    waiter?.reject(new PairingEnded(reason));
  }
}

/** A frame of a known shape, `undefined` for malformed JSON, or an unknown type (ignored). */
function parseFrame(text: string): PairingFrame | { type: 'unknown' } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const { type, data, reason } = value as Readonly<Record<string, unknown>>;
  switch (type) {
    case 'peer':
      return { type };
    case 'data':
      return typeof data === 'string' ? { type, data } : undefined;
    case 'end':
      return typeof reason === 'string' ? { type, reason: reason as PairingEnd } : undefined;
    case 'host':
    case 'guest':
      return undefined;
    default:
      return typeof type === 'string' ? { type: 'unknown' } : undefined;
  }
}

/** Base64url without padding, strictly; `undefined` for anything else. */
export function decodeBase64url(data: string): Uint8Array | undefined {
  if (!B64U.test(data) || data.length % 4 === 1) {
    return undefined;
  }
  const bytes = Buffer.from(data, 'base64url');
  return bytes.toString('base64url') === data ? new Uint8Array(bytes) : undefined;
}

/** The relay's WebSocket URL for `slot` on `origin`: `wss` for `https`, `ws` for `http`. */
export function relayUrl(origin: string, slot: string): string {
  return `${origin.replace(/^http/, 'ws')}/api/v1/pairing/${slot}`;
}
