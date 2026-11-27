// Application-level pings on the realtime connection (docs/spec/realtime.md §5). Each
// `pong` measures a round trip. The first ping of a connection, sent right after `ready`,
// is the replay barrier: its `pong` proves that every replayed event has arrived, so it
// is not counted as a round trip. A server that has ever answered (this connection or an
// earlier one) must answer it: a ping it leaves unanswered means the connection is dead,
// which TCP alone can take minutes to notice after sleep or a network change. Only a
// server that has never answered gets a timed fallback, and is not pinged again until it
// answers.

import type { ClientFrame } from '@partycast/protocol';

import type { Clock, TimerHandle } from './ports';

/** How often to ping when nobody is watching the numbers. */
export const PING_INTERVAL_MS = 15_000;
/** How often to ping while the network panel is open. */
export const WATCH_INTERVAL_MS = 2_000;
/** A server that answers pings and leaves one unanswered this long is gone. */
export const PONG_TIMEOUT_MS = 10_000;
/** From a server that never answered a ping, the replay is taken as delivered by then. */
export const CATCH_UP_FALLBACK_MS = 2_000;
/** A check soon after an answer is not worth a frame. */
export const CHECK_AFTER_MS = 5_000;
/** Pings never go closer together than this, however often the panel opens. */
export const MIN_PING_GAP_MS = 1_000;

const MAX_NONCE = 0xffff_ffff;

export interface HeartbeatOptions {
  readonly clock: Clock;
  readonly send: (frame: ClientFrame) => void;
  readonly onRoundTrip: (ms: number) => void;
  /** Once per connection: the replay is in, so queued messages may go out. */
  readonly onCaughtUp: () => void;
  readonly onDead: () => void;
}

interface Outstanding {
  readonly nonce: number;
  /** On the monotonic clock. */
  readonly sentAt: number;
  /** The first ping of the connection, whose answer waits for the replay. */
  readonly barrier: boolean;
  /** Absent once a ping to a server that never answered has gone unanswered. */
  readonly timer: TimerHandle | undefined;
}

export class Heartbeat {
  private nonce = 0;
  private outstanding: Outstanding | undefined;
  private next: TimerHandle | undefined;
  private fallback: TimerHandle | undefined;
  private running = false;
  /** Whether this server answers pings, learned across connections. */
  private answers = false;
  private caughtUp = false;
  private watching = false;
  private answeredAt = Number.NEGATIVE_INFINITY;
  private sentAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: HeartbeatOptions) {}

  /** A new connection is ready: pings at once, as the replay barrier. */
  start(): void {
    this.stop();
    this.running = true;
    this.caughtUp = false;
    this.sentAt = Number.NEGATIVE_INFINITY;
    if (!this.answers) {
      this.fallback = this.options.clock.setTimeout(() => this.catchUp(), CATCH_UP_FALLBACK_MS);
    }
    this.ping(true);
  }

  stop(): void {
    this.running = false;
    for (const timer of [this.outstanding?.timer, this.next, this.fallback]) {
      if (timer !== undefined) {
        this.options.clock.clearTimeout(timer);
      }
    }
    this.outstanding = undefined;
    this.next = undefined;
    this.fallback = undefined;
  }

  /** Pings often while `on`, for the network panel. */
  watch(on: boolean): void {
    this.watching = on;
    if (this.running && this.answers && this.outstanding === undefined) {
      this.schedule(on ? 0 : PING_INTERVAL_MS);
    }
  }

  /**
   * Checks the connection now, e.g. after waking from sleep, unless it answered just now;
   * `force` checks even then, when a request just missed the server.
   */
  check(force = false): void {
    const recent = this.options.clock.now() - this.answeredAt < CHECK_AFTER_MS;
    if (this.running && (force || !recent)) {
      this.schedule(0);
    }
  }

  receive(nonce: number): void {
    const outstanding = this.outstanding;
    if (!outstanding || nonce !== outstanding.nonce) {
      return;
    }
    if (outstanding.timer !== undefined) {
      this.options.clock.clearTimeout(outstanding.timer);
    }
    this.outstanding = undefined;
    this.answers = true;
    this.answeredAt = this.options.clock.now();
    if (!outstanding.barrier) {
      this.options.onRoundTrip(Math.max(0, this.monotonic() - outstanding.sentAt));
    }
    this.catchUp();
    this.schedule(this.watching ? WATCH_INTERVAL_MS : PING_INTERVAL_MS);
  }

  private ping(barrier = false): void {
    if (this.outstanding || !this.running) {
      return;
    }
    this.clearNext();
    const now = this.monotonic();
    this.nonce = this.nonce >= MAX_NONCE ? 1 : this.nonce + 1;
    const timer = this.options.clock.setTimeout(() => this.expired(), PONG_TIMEOUT_MS);
    this.outstanding = { nonce: this.nonce, sentAt: now, barrier, timer };
    this.sentAt = now;
    this.options.send({ type: 'ping', nonce: this.nonce });
  }

  private expired(): void {
    const outstanding = this.outstanding;
    if (this.answers) {
      // Answered before, silent now: the connection is gone. A barrier that times out
      // may mean the server was downgraded, so the next connection falls back.
      this.answers = !outstanding?.barrier;
      this.stop();
      this.options.onDead();
    } else if (outstanding) {
      // Never answered: keep waiting for this one, without a deadline, and ping no more.
      this.outstanding = { ...outstanding, timer: undefined };
    }
  }

  private catchUp(): void {
    if (this.fallback !== undefined) {
      this.options.clock.clearTimeout(this.fallback);
      this.fallback = undefined;
    }
    if (!this.caughtUp) {
      this.caughtUp = true;
      this.options.onCaughtUp();
    }
  }

  /** Pings in `ms`, but never sooner than the minimum gap after the last ping. */
  private schedule(ms: number): void {
    this.clearNext();
    const gap = this.sentAt + MIN_PING_GAP_MS - this.monotonic();
    this.next = this.options.clock.setTimeout(
      () => {
        this.next = undefined;
        this.ping();
      },
      Math.max(ms, gap, 0),
    );
  }

  private clearNext(): void {
    if (this.next !== undefined) {
      this.options.clock.clearTimeout(this.next);
      this.next = undefined;
    }
  }

  private monotonic(): number {
    return this.options.clock.monotonic?.() ?? this.options.clock.now();
  }
}
