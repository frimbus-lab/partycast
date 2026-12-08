// Sends the member's changes to messages and keeps the overlay of them (`optimistic.ts`)
// in step with the requests' answers. The channel's chat holds the overlay, and lets go
// of accepted changes as realtime events show them applied (`channel-chat.ts`).

import type { Clock, TimerHandle } from '../../connection/ports';
import type { RestResult } from '../../connection/rest';
import { type Change, confirmed, dropped, type Overlay, started } from './optimistic';

/** How long an accepted change shows while no event has shown it applied. */
export const CONFIRM_GRACE_MS = 5_000;

export type Failure = Exclude<RestResult<never>, { ok: true }>;

/** Where the changes go: the overlay they show in, and who hears of a refusal. */
export interface ChangeTarget {
  change(change: (overlay: Overlay) => Overlay): void;
  refused(change: Change, failure: Failure): void;
}

export class PendingChanges {
  private counter = 0;
  /** Counts the stops, so an answer to a request made before one is ignored. */
  private stops = 0;
  private readonly timers = new Set<TimerHandle>();

  constructor(
    private readonly clock: Clock,
    private readonly target: ChangeTarget,
  ) {}

  /**
   * Shows `change` to message `messageId` at once and sends `request`; a refusal drops the
   * change again and is told to the target.
   */
  run(messageId: number, change: Change, request: () => Promise<RestResult<unknown>>): void {
    this.counter += 1;
    const key = this.counter;
    const stops = this.stops;
    const { target } = this;
    target.change((now) => started(now, key, messageId, change));
    const settle = (result: RestResult<unknown>) => {
      if (stops !== this.stops) {
        return;
      }
      if (!result.ok) {
        target.change((now) => dropped(now, key));
        target.refused(change, result);
        return;
      }
      target.change((now) => confirmed(now, key));
      if (change.kind !== 'delete') {
        this.after(CONFIRM_GRACE_MS, () => target.change((now) => dropped(now, key)));
      }
    };
    request().then(settle, () => settle({ ok: false, reason: 'unexpected' }));
  }

  /** Clears the timers, and ignores the answers still to come. */
  stop(): void {
    this.stops += 1;
    for (const handle of this.timers) {
      this.clock.clearTimeout(handle);
    }
    this.timers.clear();
  }

  private after(ms: number, callback: () => void): void {
    const handle = this.clock.setTimeout(() => {
      this.timers.delete(handle);
      callback();
    }, ms);
    this.timers.add(handle);
  }
}
