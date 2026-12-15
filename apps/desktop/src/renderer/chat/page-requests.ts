// HTTP pages for one channel's timeline. A replacing request supersedes every request
// before it; extending ones run one at a time. Each is tagged with a generation, so an
// answer to a superseded request is ignored, and the live events that arrived while it was
// out are applied again on top of the page it brings.

import type { Message } from '@partycast/protocol';

import type { RestResult } from '../connection/rest';
import type { ServerConnection } from '../store/server-connection';
import { fetchPage, type PageRequest } from './api';
import { applyLive, follows, type LiveEvent, LiveLog } from './live';
import type { Timeline } from './timeline';

export type LoadFailure = Exclude<RestResult<never>, { ok: true }>;

export type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly failure: LoadFailure };

/** The channel whose pages these are, and the timeline they go to. */
export interface PageTarget {
  readonly connection: ServerConnection;
  readonly channelId: number;
  /** Whether the reader is at the bottom, where arrivals keep the view at the live end. */
  readonly following: { readonly current: boolean };
  /** The timeline as it is now. */
  timeline(): Timeline;
  /** A page arrived: the timeline with it. */
  show(timeline: Timeline): void;
  failed(failure: LoadFailure): void;
  /** Whether a page is loading, told as requests go out and come back. */
  busy(busy: boolean): void;
}

export class PageRequests {
  /** The live events to apply again over a page; the channel records each one here. */
  readonly log = new LiveLog();
  private generation = 0;
  private extending = false;
  /** Requests without an answer yet. */
  private out = 0;

  constructor(private readonly target: PageTarget) {}

  /**
   * Replaces the timeline with what `build` makes of the page, unless it makes nothing;
   * `shown` is called just before it shows. Resolves with the page, `null` when it failed,
   * or `undefined` when it was superseded.
   */
  replace(
    page: PageRequest,
    build: (page: Message[]) => Timeline | undefined,
    shown?: () => void,
  ): Promise<Message[] | null | undefined> {
    this.supersede();
    return this.request(page, build, shown);
  }

  extend(page: PageRequest, merge: (timeline: Timeline, page: Message[]) => Timeline): void {
    if (this.extending) {
      return;
    }
    this.extending = true;
    const tag = this.generation;
    const ended = () => {
      // After a replacement, `extending` belongs to a newer request.
      if (tag === this.generation) {
        this.extending = false;
      }
    };
    // Ended before the page shows: the view may ask for the next one as it renders this.
    this.request(page, (value) => merge(this.target.timeline(), value), ended)
      .catch(reportFailure)
      .finally(ended);
  }

  /** Every request out is superseded: its answer is ignored when it comes. */
  supersede(): void {
    this.generation += 1;
    this.extending = false;
  }

  /**
   * Fetches `page` and shows what `build` makes of it, with the live events since the
   * request applied on top, unless superseded. `shown` is called first, in the same turn,
   * so what it changes is seen together with the page.
   */
  private async request(
    page: PageRequest,
    build: (page: Message[]) => Timeline | undefined,
    shown?: () => void,
  ): Promise<Message[] | null | undefined> {
    const tag = this.generation;
    const { connection, channelId } = this.target;
    const start = this.log.begin();
    this.count(1);
    try {
      const result = await fetchPage(connection.rest, channelId, page);
      if (tag !== this.generation) {
        return undefined;
      }
      if (!result.ok) {
        this.target.failed(result);
        return null;
      }
      const timeline = build(result.value);
      if (timeline) {
        shown?.();
        this.target.show(this.replayed(timeline, this.log.since(start)));
      }
      return result.value;
    } finally {
      this.log.end();
      this.count(-1);
    }
  }

  private count(change: number): void {
    this.out += change;
    this.target.busy(this.out > 0);
  }

  private replayed(timeline: Timeline, events: readonly LiveEvent[]): Timeline {
    return events.reduce(
      (now, event) => applyLive(now, event, follows(this.target, event)),
      timeline,
    );
  }
}

function reportFailure(error: unknown): void {
  console.error('Could not load messages', error);
}
