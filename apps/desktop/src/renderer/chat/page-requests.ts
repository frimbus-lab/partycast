// HTTP pages for one channel's timeline. A replacing request supersedes every request
// before it; extending ones run one at a time. Each is tagged with a generation, so an
// answer to a superseded request is ignored, and the live events that arrived while it was
// out are applied again on top of the page it brings.

import type { Message } from '@partycast/protocol';

import { fetchPage, type PageRequest } from './api';
import { applyLive, follows, type LiveEvent } from './live';
import type { Timeline } from './timeline';
import type { ActionContext } from './useTimeline';

export class PageRequests {
  private generation = 0;
  private extending = false;

  constructor(private readonly context: ActionContext) {}

  /**
   * Replaces the timeline with what `build` makes of the page, unless it makes nothing.
   * Resolves with the page, `null` when it failed, or `undefined` when it was superseded.
   */
  replace(
    page: PageRequest,
    build: (page: Message[]) => Timeline | undefined,
  ): Promise<Message[] | null | undefined> {
    this.generation += 1;
    this.extending = false;
    return this.request(page, (value, events) => {
      const timeline = build(value);
      if (timeline) {
        this.context.setTimeline(() => this.replayed(timeline, events));
      }
      return timeline !== undefined;
    });
  }

  extend(page: PageRequest, merge: (timeline: Timeline, page: Message[]) => Timeline): void {
    if (this.extending) {
      return;
    }
    this.extending = true;
    const tag = this.generation;
    this.request(page, (value, events) => {
      this.context.setTimeline((now) => this.replayed(merge(now, value), events));
      return true;
    })
      .catch(reportFailure)
      .finally(() => {
        // After a replacement, `extending` belongs to a newer request.
        if (tag === this.generation) {
          this.extending = false;
        }
      });
  }

  /**
   * Fetches `page` and `apply`s it with the live events since the request, unless
   * superseded; `apply` says whether the page was shown.
   */
  private async request(
    page: PageRequest,
    apply: (page: Message[], events: readonly LiveEvent[]) => boolean,
  ): Promise<Message[] | null | undefined> {
    const tag = this.generation;
    const { log, source, setLoad, setLoading } = this.context;
    const start = log.begin();
    setLoading((count) => count + 1);
    try {
      const result = await fetchPage(source.connection.rest, source.channelId, page);
      if (tag !== this.generation) {
        return undefined;
      }
      if (!result.ok) {
        setLoad({ kind: 'failed', failure: result });
        return null;
      }
      if (apply(result.value, log.since(start))) {
        setLoad({ kind: 'ready' });
      }
      return result.value;
    } finally {
      log.end();
      setLoading((count) => count - 1);
    }
  }

  private replayed(timeline: Timeline, events: readonly LiveEvent[]): Timeline {
    const { source } = this.context;
    return events.reduce((now, event) => applyLive(now, event, follows(source, event)), timeline);
  }
}

function reportFailure(error: unknown): void {
  console.error('Could not load messages', error);
}
