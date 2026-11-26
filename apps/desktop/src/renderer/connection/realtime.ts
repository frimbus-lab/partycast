// The realtime WebSocket of one server, exactly as docs/spec/realtime.md specifies: a
// `hello` with the token and resume cursor, `ready`, ordered events that advance the
// cursor, the 4001–4004 close codes, and reconnects with backoff and jitter.

import {
  API_V1,
  CLOSE,
  type ClientStatus,
  type Cursor,
  type ServerFrame,
} from '@partycast/protocol';

import type { Failure, FailureReason } from '../i18n/failures';
import { backoffDelay } from './backoff';
import { decodeFrame, encodeFrame } from './frames';
import type { Clock, OpenSocket, Socket, TimerHandle } from './ports';
import type { SessionKeeper, TokenResult } from './session';

/** The server relays at most one typing frame every 3 seconds per connection. */
export const TYPING_INTERVAL_MS = 3_000;
/** 4003 closures, without a stable connection between them, before the client stops. */
export const MAX_PROTOCOL_CLOSES = 3;
/**
 * A connection that stays up this long after `ready` is stable: only then do the
 * backoff and the 4003 count start over, so a server that accepts and then drops
 * connections at once still meets growing delays.
 */
export const STABLE_AFTER_MS = 30_000;
const NORMAL_CLOSURE = 1000;

export type RealtimeStatus =
  | { readonly state: 'connecting' }
  | { readonly state: 'connected' }
  | { readonly state: 'reconnecting'; readonly attempt: number; readonly delayMs: number }
  | { readonly state: 'failed'; readonly failure: Failure }
  | { readonly state: 'stopped' };

export interface RealtimeOptions {
  readonly origin: string;
  readonly session: Pick<SessionKeeper, 'token' | 'refresh'>;
  readonly openSocket: OpenSocket;
  readonly clock: Clock;
  readonly random: () => number;
  /** `ready`, then each new event once, in order. */
  readonly onFrame: (frame: ServerFrame) => void;
  readonly onStatus: (status: RealtimeStatus) => void;
}

/** Failures that may pass by themselves, so the client keeps retrying. */
const TRANSIENT: ReadonlySet<FailureReason> = new Set<FailureReason>([
  'unreachable',
  'not_partycast',
  'unexpected',
  'busy',
  'rate_limited',
  'internal',
]);

export const isTransient = (failure: Failure): boolean => TRANSIENT.has(failure.reason);

/** `wss://host/api/v1/realtime` for `https://host`, `ws://` for loopback `http`. */
export function realtimeUrl(origin: string): string {
  return `${origin.replace(/^http/, 'ws')}${API_V1}/realtime`;
}

export class RealtimeClient {
  private socket: Socket | undefined;
  /** Bumped whenever the current socket or pending sign-in is abandoned. */
  private generation = 0;
  private running = false;
  private ready = false;
  private attempt = 0;
  private timer: TimerHandle | undefined;
  private stableTimer: TimerHandle | undefined;
  /** The token sent in the latest `hello`; a 4001 rejects this one. */
  private sentToken: string | undefined;
  private cursor: Cursor | undefined;
  private rejectedTokens = 0;
  private protocolCloses = 0;
  private typedAt = Number.NEGATIVE_INFINITY;
  private presence: ClientStatus = 'online';

  constructor(private readonly options: RealtimeOptions) {}

  /** The newest position processed, sent as `resume` when reconnecting. */
  get position(): Cursor | undefined {
    return this.cursor;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.attempt = 0;
    this.rejectedTokens = 0;
    this.protocolCloses = 0;
    this.options.onStatus({ state: 'connecting' });
    this.connectSafely('token');
  }

  stop(): void {
    this.abandon();
    this.running = false;
    this.options.onStatus({ state: 'stopped' });
  }

  /** Reconnects now: after a failure, or to skip a backoff wait. */
  retry(): void {
    this.abandon();
    this.running = false;
    this.start();
  }

  /** Drops the connection and reconnects with backoff, e.g. after a failed refetch. */
  reconnect(): void {
    if (this.running) {
      this.abandon();
      this.scheduleReconnect();
    }
  }

  /** Stops with `failure`, which the user must act on. */
  fail(failure: Failure): void {
    this.abandon();
    this.running = false;
    this.options.onStatus({ state: 'failed', failure });
  }

  /** Says the member is typing in `channelId`; sends at most one frame per interval. */
  typing(channelId: number): boolean {
    const now = this.options.clock.now();
    const valid = Number.isSafeInteger(channelId) && channelId > 0;
    if (!valid || !this.ready || now - this.typedAt < TYPING_INTERVAL_MS) {
      return false;
    }
    this.typedAt = now;
    this.socket?.send(encodeFrame({ type: 'typing', channelId }));
    return true;
  }

  /**
   * This device's status (realtime.md §4), sent now if connected and again on every new
   * connection, which the server starts as `online`.
   */
  setStatus(status: ClientStatus): void {
    this.presence = status;
    if (this.ready) {
      this.socket?.send(encodeFrame({ type: 'status', status }));
    }
  }

  private abandon(): void {
    this.generation += 1;
    this.ready = false;
    this.clearTimers();

    this.socket?.close(NORMAL_CLOSURE, 'client closed');
    this.socket = undefined;
  }

  private clearTimers(): void {
    for (const timer of [this.timer, this.stableTimer]) {
      if (timer !== undefined) {
        this.options.clock.clearTimeout(timer);
      }
    }
    this.timer = undefined;
    this.stableTimer = undefined;
  }

  /** Connects; anything unforeseen stops the client rather than leaving it stuck. */
  private connectSafely(source: 'token' | 'refresh'): void {
    this.connect(source).catch((error: unknown) => {
      console.error(`Realtime connection to ${this.options.origin} failed`, error);
      this.fail({ reason: 'unexpected' });
    });
  }

  private async connect(source: 'token' | 'refresh'): Promise<void> {
    const generation = ++this.generation;
    const { session } = this.options;
    const token = await (source === 'refresh' ? session.refresh(this.sentToken) : session.token());
    if (generation !== this.generation) {
      return;
    }
    if (!token.ok) {
      this.signInFailed(token);
      return;
    }
    const current = () => generation === this.generation;
    this.socket = this.options.openSocket(realtimeUrl(this.options.origin), {
      open: () => current() && this.hello(token.token),
      message: (text) => current() && this.receive(text),
      close: (code) => current() && this.closed(code),
    });
  }

  private hello(token: string): void {
    this.sentToken = token;
    const resume = this.cursor;
    this.socket?.send(
      encodeFrame(resume ? { type: 'hello', token, resume } : { type: 'hello', token }),
    );
  }

  private receive(text: string): void {
    const frame = decodeFrame(text);
    if (frame === undefined) {
      return;
    }
    if (frame.type === 'ready') {
      this.onReady(frame);
      return;
    }
    const cursor = this.cursor;
    // Events come only after `ready`; a `seq` already processed is never applied twice.
    if (!this.ready || cursor === undefined || frame.seq <= cursor.seq) {
      return;
    }
    this.cursor = { epoch: cursor.epoch, seq: frame.seq };
    this.options.onFrame(frame);
  }

  private onReady(frame: Extract<ServerFrame, { type: 'ready' }>): void {
    // Resumed: the missed events follow, numbered after our cursor. Otherwise start over.
    if (!frame.resumed || this.cursor?.epoch !== frame.cursor.epoch) {
      this.cursor = frame.cursor;
    }
    this.ready = true;
    this.rejectedTokens = 0;
    this.stableTimer = this.options.clock.setTimeout(() => {
      this.stableTimer = undefined;
      this.attempt = 0;
      this.protocolCloses = 0;
    }, STABLE_AFTER_MS);
    this.options.onStatus({ state: 'connected' });
    this.socket?.send(encodeFrame({ type: 'status', status: this.presence }));
    this.options.onFrame(frame);
  }

  private closed(code: number): void {
    this.socket = undefined;
    this.ready = false;
    this.clearTimers();
    this.rejectedTokens = code === CLOSE.unauthorized ? this.rejectedTokens + 1 : 0;
    this.protocolCloses += code === CLOSE.protocol ? 1 : 0;
    if (this.rejectedTokens > 1) {
      // A fresh token was rejected too: the membership or session is gone.
      this.fail({ reason: 'unauthorized' });
    } else if (code === CLOSE.unauthorized) {
      this.restart();
    } else if (code === CLOSE.tooManyConnections) {
      this.fail({ reason: 'too_many_connections' });
    } else if (this.protocolCloses >= MAX_PROTOCOL_CLOSES) {
      this.fail({ reason: 'protocol' });
    } else {
      // 4002 (fell behind), 1001 and network failures: resume from the cursor, with
      // backoff, so a client that keeps falling behind does not hammer the server.
      this.scheduleReconnect();
    }
  }

  /** Signs in again and reconnects at once, keeping the cursor so the server can resume. */
  private restart(): void {
    this.options.onStatus({ state: 'reconnecting', attempt: this.attempt, delayMs: 0 });
    this.connectSafely('refresh');
  }

  private signInFailed({ ok: _, ...failure }: Exclude<TokenResult, { ok: true }>): void {
    if (isTransient(failure)) {
      this.scheduleReconnect();
    } else {
      this.fail(failure);
    }
  }

  private scheduleReconnect(): void {
    const delayMs = backoffDelay(this.attempt, this.options.random());
    this.attempt += 1;
    this.options.onStatus({ state: 'reconnecting', attempt: this.attempt, delayMs });
    const generation = this.generation;
    this.timer = this.options.clock.setTimeout(() => {
      this.timer = undefined;
      if (generation === this.generation) {
        this.connectSafely('token');
      }
    }, delayMs);
  }
}
