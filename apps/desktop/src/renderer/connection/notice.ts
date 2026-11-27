// What the person sees about one connection, over time: nothing during a blip, a slim
// notice once trouble outlasts the grace period, a brief "Reconnected" when it ends, and
// at once a failure they must act on. The status line beside the channels follows the
// same rule, so a blip changes nothing on screen.

import type { Failure } from '../i18n/failures';
import type { LinkProblem } from './problem';
import type { RealtimeStatus } from './realtime-status';

/** Trouble shorter than this shows nothing. */
export const GRACE_MS = 3_000;
/** How long "Reconnected" stays after trouble that was shown. */
export const RECONNECTED_MS = 2_500;

export type Notice =
  | { readonly kind: 'none' }
  /** `first` until a connection has ever been ready, so it reads "Connecting". */
  | {
      readonly kind: 'trouble';
      readonly problem: LinkProblem;
      readonly retryAt: number | undefined;
      readonly first: boolean;
    }
  | { readonly kind: 'stopped'; readonly failure: Failure }
  | { readonly kind: 'reconnected' };

export type DisplayStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'failed';

export interface ConnectionView {
  readonly notice: Notice;
  readonly display: DisplayStatus;
  /** When the view changes by time alone (the grace period or "Reconnected" ending). */
  readonly changesAt: number | undefined;
}

export interface LinkState {
  readonly status: RealtimeStatus;
  /** Whether the snapshot has loaded; connected without it still counts as trouble. */
  readonly synced: boolean;
}

const NONE: Notice = { kind: 'none' };

/** Remembers what was shown, so it can say "Reconnected" once. Reading twice is harmless. */
export class NoticeTracker {
  private shown = false;
  private everConnected = false;
  private reconnectedAt: number | undefined;

  read({ status, synced }: LinkState, now: number): ConnectionView {
    switch (status.state) {
      case 'connected':
        return synced ? this.connected(now) : this.waiting(undefined, now);
      case 'connecting':
      case 'reconnecting':
        return this.waiting(status, now);
      case 'failed':
        this.shown = true;
        this.reconnectedAt = undefined;
        return {
          notice: { kind: 'stopped', failure: status.failure },
          display: 'failed',
          changesAt: undefined,
        };
      default:
        return { notice: NONE, display: 'failed', changesAt: undefined };
    }
  }

  private connected(now: number): ConnectionView {
    this.everConnected = true;
    if (this.shown) {
      this.shown = false;
      this.reconnectedAt = now;
    }
    const until = this.reconnectedAt === undefined ? 0 : this.reconnectedAt + RECONNECTED_MS;
    if (now < until) {
      return { notice: { kind: 'reconnected' }, display: 'connected', changesAt: until };
    }
    this.reconnectedAt = undefined;
    return { notice: NONE, display: 'connected', changesAt: undefined };
  }

  /** Without a usable connection: quiet during the grace period, then a notice. */
  private waiting(
    status: Extract<RealtimeStatus, { state: 'connecting' | 'reconnecting' }> | undefined,
    now: number,
  ): ConnectionView {
    this.reconnectedAt = undefined;
    const since = status?.since ?? Number.NEGATIVE_INFINITY;
    const calm = this.everConnected ? 'connected' : 'connecting';
    if (!this.shown && now - since < GRACE_MS) {
      return { notice: NONE, display: calm, changesAt: since + GRACE_MS };
    }
    if (!status && !this.shown) {
      return { notice: NONE, display: calm, changesAt: undefined };
    }
    this.shown = true;
    const problem = status?.state === 'reconnecting' ? status.problem : 'lost';
    const retryAt = status?.state === 'reconnecting' ? status.retryAt : undefined;
    const notice = { kind: 'trouble', problem, retryAt, first: !this.everConnected } as const;
    return {
      notice,
      display: problem === 'offline' ? 'offline' : 'reconnecting',
      changesAt: undefined,
    };
  }
}
