// The realtime WebSocket of one server, exactly as docs/spec/realtime.md specifies: a
// `hello` with the token and resume cursor, `ready`, ordered events that advance the
// cursor, the 4001–4004 close codes, pings, and reconnects with backoff and jitter that
// a wake, focus or the network coming back cut short. `trouble.ts` tells the outage.

import { CLOSE, type ClientStatus, type Cursor, type ServerFrame } from '@partycast/protocol';

import type { Result, ServerProbe } from '../../shared/servers';
import type { Failure } from '../i18n/failures';
import { AttemptGate } from './attempts';
import { backoffDelay } from './backoff';
import { type DeliveredFrame, decodeFrame, encodeFrame } from './frames';
import { Heartbeat } from './heartbeat';
import { LinkStats } from './link-stats';
import type { Clock, OpenSocket, Socket, TimerHandle } from './ports';
import {
  CONNECT_TIMEOUT_MS,
  FOCUS_RETRY_AFTER_MS,
  isTransient,
  MAX_PROTOCOL_CLOSES,
  type RealtimeStatus,
  realtimeUrl,
  STABLE_AFTER_MS,
  TYPING_INTERVAL_MS,
  type Wake,
} from './realtime-status';
import type { SessionKeeper, TokenResult } from './session';
import { Trouble } from './trouble';

const NORMAL_CLOSURE = 1000;

export interface RealtimeOptions {
  readonly origin: string;
  readonly session: Pick<SessionKeeper, 'token' | 'refresh'>;
  readonly openSocket: OpenSocket;
  readonly clock: Clock;
  readonly random: () => number;
  /** `ready`, then each new event once, in order. */
  readonly onFrame: (frame: DeliveredFrame) => void;
  readonly onStatus: (status: RealtimeStatus) => void;
  /** Whether the system has a network at all (`navigator.onLine`). */
  readonly online?: () => boolean;
  /** Asks the main process why the server does not answer; see `servers.probe`. */
  readonly probe?: (origin: string) => Promise<Result<ServerProbe>>;
  /** Shared by every server, to limit simultaneous attempts. */
  readonly gate?: AttemptGate;
}

export class RealtimeClient {
  readonly stats = new LinkStats();
  private socket: Socket | undefined;
  /** Bumped whenever the current socket or pending sign-in is abandoned. */
  private generation = 0;
  private running = false;
  private ready = false;
  private attempt = 0;
  private timer: TimerHandle | undefined;
  private stableTimer: TimerHandle | undefined;
  private connectTimer: TimerHandle | undefined;
  private release: (() => void) | undefined;
  /** The token sent in the latest `hello`; a 4001 rejects this one. */
  private sentToken: string | undefined;
  private cursor: Cursor | undefined;
  private rejectedTokens = 0;
  private protocolCloses = 0;
  private typedAt = Number.NEGATIVE_INFINITY;
  private presence: ClientStatus = 'online';
  private attemptedAt = Number.NEGATIVE_INFINITY;
  private connectedSince = 0;
  private readonly heartbeat: Heartbeat;
  private readonly gate: AttemptGate;
  private readonly trouble: Trouble;

  constructor(private readonly options: RealtimeOptions) {
    this.gate = options.gate ?? new AttemptGate(Number.POSITIVE_INFINITY);
    this.trouble = new Trouble({
      ...options,
      active: () => this.running && !this.ready,
      fail: (failure) => this.fail(failure),
    });
    this.heartbeat = new Heartbeat({
      clock: options.clock,
      send: (frame) => this.socket?.send(encodeFrame(frame)),
      onRoundTrip: (ms) => this.stats.record(ms, options.clock.now()),
      onCaughtUp: () => this.emitConnected(true),
      onDead: () => this.reconnect(),
    });
  }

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
    this.options.onStatus({ state: 'connecting', since: this.trouble.begin() });
    this.connectSafely('token', false);
  }

  stop(): void {
    this.abandon();
    this.running = false;
    this.options.onStatus({ state: 'stopped' });
  }

  /** Reconnects now: after a failure, or to skip a backoff wait. */
  retry(): void {
    if (this.running && !this.ready) {
      this.attemptNow(true);
      return;
    }
    this.abandon();
    this.running = false;
    this.start();
  }

  /** Drops the connection and reconnects with backoff, e.g. after a failed refetch. */
  reconnect(): void {
    if (this.running) {
      this.lose();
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

  /**
   * Something suggests the network changed: the system went online or offline, woke from
   * sleep, or the window got focus. A live connection is checked; a wait is cut short.
   */
  wake(reason: Wake): void {
    if (!this.running) {
      return;
    }
    if (this.ready) {
      if (reason !== 'focus') {
        this.heartbeat.check();
      }
    } else if (reason === 'offline') {
      this.trouble.set('offline');
    } else if (this.timer !== undefined) {
      const recent = this.options.clock.now() - this.attemptedAt < FOCUS_RETRY_AFTER_MS;
      if (reason !== 'focus' || !recent) {
        this.attemptNow(reason !== 'focus');
      }
    }
  }

  /** Pings now, even right after an answer: a request just missed the server. */
  check(): void {
    if (this.ready) {
      this.heartbeat.check(true);
    }
  }

  /** Pings often while someone watches the network panel. */
  watch(on: boolean): void {
    this.heartbeat.watch(on);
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
    this.heartbeat.stop();
    this.stats.disconnected();
    this.endAttempt();
    for (const timer of [this.timer, this.stableTimer]) {
      if (timer !== undefined) {
        this.options.clock.clearTimeout(timer);
      }
    }
    this.timer = undefined;
    this.stableTimer = undefined;
    this.socket?.close(NORMAL_CLOSURE, 'client closed');
    this.socket = undefined;
  }

  /** Frees the attempt's slot in the gate and its timeout. */
  private endAttempt(): void {
    if (this.connectTimer !== undefined) {
      this.options.clock.clearTimeout(this.connectTimer);
      this.connectTimer = undefined;
    }
    this.release?.();
    this.release = undefined;
  }

  /** A ready connection was lost: trouble starts now. */
  private lose(): void {
    if (this.ready) {
      this.trouble.begin();
    }
  }

  /** Ends a backoff wait with an attempt now; `fresh` restarts the backoff too. */
  private attemptNow(fresh: boolean): void {
    if (this.connectTimer !== undefined || this.release !== undefined) {
      return;
    }
    this.abandon();
    if (fresh) {
      this.attempt = 0;
    }
    this.connectSafely('token');
  }

  /**
   * Connects, saying so unless `announce` is false (the first attempt, already reported
   * as `connecting`). Anything unforeseen stops the client rather than leaving it stuck.
   */
  private connectSafely(source: 'token' | 'refresh', announce = true): void {
    this.attemptedAt = this.options.clock.now();
    if (announce) {
      this.trouble.report(this.attempt, undefined);
    }
    this.connect(source).catch((error: unknown) => {
      console.error(`Realtime connection to ${this.options.origin} failed`, error);
      this.fail({ reason: 'unexpected' });
    });
  }

  private async connect(source: 'token' | 'refresh'): Promise<void> {
    const generation = ++this.generation;
    const release = await this.gate.acquire();
    if (generation !== this.generation) {
      release();
      return;
    }
    this.release = release;
    const { session } = this.options;
    const token = await (source === 'refresh' ? session.refresh(this.sentToken) : session.token());
    if (generation !== this.generation) {
      return;
    }
    if (!token.ok) {
      this.endAttempt();
      this.signInFailed(token);
      return;
    }
    this.open(generation, token.token);
  }

  private open(generation: number, token: string): void {
    const current = () => generation === this.generation;
    this.connectTimer = this.options.clock.setTimeout(() => {
      this.connectTimer = undefined;
      if (current()) {
        this.socket?.close(NORMAL_CLOSURE, 'timed out');
        this.closed(1006);
      }
    }, CONNECT_TIMEOUT_MS);
    this.socket = this.options.openSocket(realtimeUrl(this.options.origin), {
      open: () => current() && this.hello(token),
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
    if (frame.type === 'pong') {
      this.heartbeat.receive(frame.nonce);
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
    this.endAttempt();
    this.stableTimer = this.options.clock.setTimeout(() => {
      this.stableTimer = undefined;
      this.attempt = 0;
      this.protocolCloses = 0;
    }, STABLE_AFTER_MS);
    this.connectedSince = this.options.clock.now();
    this.stats.connected(this.connectedSince);
    this.emitConnected(false);
    this.socket?.send(encodeFrame({ type: 'status', status: this.presence }));
    this.heartbeat.start();
    this.options.onFrame(frame);
  }

  private closed(code: number): void {
    const wasReady = this.ready;
    this.lose();
    this.socket = undefined;
    this.abandon();
    this.rejectedTokens = code === CLOSE.unauthorized ? this.rejectedTokens + 1 : 0;
    this.protocolCloses += code === CLOSE.protocol ? 1 : 0;
    if (this.rejectedTokens > 1) {
      // A fresh token was rejected too: the membership or session is gone.
      this.fail({ reason: 'unauthorized' });
    } else if (code === CLOSE.unauthorized) {
      this.connectSafely('refresh');
    } else if (code === CLOSE.tooManyConnections) {
      this.fail({ reason: 'too_many_connections' });
    } else if (this.protocolCloses >= MAX_PROTOCOL_CLOSES) {
      this.fail({ reason: 'protocol' });
    } else {
      // 4002 (fell behind), 1001 and network failures: resume from the cursor, with
      // backoff, so a client that keeps falling behind does not hammer the server.
      this.scheduleReconnect();
      if (!wasReady) {
        this.trouble.classify();
      }
    }
  }

  private signInFailed({ ok: _, ...failure }: Exclude<TokenResult, { ok: true }>): void {
    if (isTransient(failure)) {
      this.trouble.failed(failure);
      this.scheduleReconnect();
    } else {
      this.fail(failure);
    }
  }

  private scheduleReconnect(): void {
    const delayMs = backoffDelay(this.attempt, this.options.random());
    this.attempt += 1;
    this.trouble.report(this.attempt, this.options.clock.now() + delayMs);
    const generation = this.generation;
    this.timer = this.options.clock.setTimeout(() => {
      this.timer = undefined;
      if (generation === this.generation) {
        this.connectSafely('token');
      }
    }, delayMs);
  }

  private emitConnected(caughtUp: boolean): void {
    if (this.ready) {
      this.options.onStatus({ state: 'connected', since: this.connectedSince, caughtUp });
    }
  }
}
