// Gathers the messages arriving in the open channel into batches for a screen reader
// (`announce.ts` words them). A batch is spoken `ANNOUNCE_DELAY_MS` after its first
// message, so a burst is one announcement. After speaking, the next batch waits until the
// reader has had time to hear this one (`GAP_MS_PER_CHARACTER`, at least `MIN_GAP_MS`),
// so polite announcements never queue up in the screen reader; what arrives meanwhile
// joins one batch, which a busy channel then hears summed up. A message edited before
// it is spoken is spoken as edited, and one deleted is not spoken at all.

import type { Clock, TimerHandle } from '../connection/ports';
import type { Translate } from '../i18n/types';
import type { ServerState } from '../store/server-state';
import { type Arrival, arrivalOf } from './announce';
import type { LiveEvent } from './live';

/** How long arrivals gather before they are spoken together. */
export const ANNOUNCE_DELAY_MS = 1_000;
/** The shortest time from one announcement to the next. */
export const MIN_GAP_MS = 5_000;
/** About how long a screen reader takes per character, at a brisk default rate. */
export const GAP_MS_PER_CHARACTER = 50;

/** Names and the reader, as they are when a message arrives. */
export interface ArrivalContext {
  readonly t: Translate;
  readonly state: ServerState;
}

export class ArrivalQueue {
  private batch: Arrival[] = [];
  private timer: TimerHandle | undefined;
  /** When the reader will have heard the last announcement. */
  private quietAt = Number.NEGATIVE_INFINITY;

  /** `speak` announces a batch and returns the lines it spoke. */
  constructor(
    private readonly clock: Clock,
    private readonly speak: (batch: readonly Arrival[]) => readonly string[],
  ) {}

  /** A live event for the channel: others' new messages, and changes to waiting ones. */
  heard(event: LiveEvent | undefined, { t, state }: ArrivalContext): void {
    if (event?.kind === 'created' && event.message.authorId !== state.me?.id) {
      this.batch.push(arrivalOf(t, state, event.message));
      this.schedule();
    } else if (event?.kind === 'updated') {
      const { message } = event;
      this.batch = this.batch.map((a) => (a.id === message.id ? arrivalOf(t, state, message) : a));
    } else if (event?.kind === 'deleted') {
      this.batch = this.batch.filter((arrival) => arrival.id !== event.id);
    }
  }

  /** Nothing more is spoken: the channel closed. */
  stop(): void {
    if (this.timer !== undefined) {
      this.clock.clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.batch = [];
  }

  private schedule(): void {
    if (this.timer === undefined) {
      const wait = Math.max(ANNOUNCE_DELAY_MS, this.quietAt - this.clock.now());
      this.timer = this.clock.setTimeout(() => this.flush(), wait);
    }
  }

  private flush(): void {
    this.timer = undefined;
    if (this.batch.length === 0) {
      return;
    }
    const characters = this.speak(this.batch).join(' ').length;
    this.quietAt = this.clock.now() + Math.max(MIN_GAP_MS, characters * GAP_MS_PER_CHARACTER);
    this.batch = [];
  }
}
