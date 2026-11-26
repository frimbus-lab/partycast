// Shows system notifications, at most one per channel every few seconds: the first
// message of a burst shows at once; those that follow within `COALESCE_MS` are counted and
// shown together, as one notification that replaces the channel's last, when that time
// is up. A burst that keeps going shows one notification per interval. Across every
// channel, a token bucket allows a burst of `NOTIFICATION_BURST`, then one every
// `NOTIFICATION_INTERVAL_MS`, so a compromised renderer cannot flood the desktop. Pure
// apart from its ports, so a fake clock tests it; `electron.ts` adapts Electron's
// Notification.

import type { Locale } from '../../shared/locale';
import type { NotificationRequest, NotificationTarget } from '../../shared/notifications';
import type { IdleTimers } from '../idle';
import { TokenBucket } from './bucket';
import { type NotificationContent, notificationContent } from './text';

/** How long a channel's notifications are gathered into one. */
export const COALESCE_MS = 4_000;
/** Notifications shown at once across every channel, at most, then one per interval. */
export const NOTIFICATION_BURST = 5;
export const NOTIFICATION_INTERVAL_MS = 1_000;

/** A request the handlers checked and cleaned, with the server's name from the registry. */
export type ShownRequest = NotificationRequest & { readonly server: string };

/** A notification on screen, which a newer one for its channel replaces. */
export interface Shown {
  close(): void;
}

export interface NotificationPorts {
  /** Shows `content`; `click` runs when the person clicks it. `undefined` if unsupported. */
  show(content: NotificationContent, click: () => void): Shown | undefined;
  /** Brings the app forward at the message the notification was about. */
  open(target: NotificationTarget): void;
  readonly timers: IdleTimers;
  readonly locale: () => Locale;
  /** Milliseconds, for the rate limit. */
  readonly now: () => number;
}

interface Burst {
  /** Messages since the last notification shown for the channel. */
  count: number;
  latest: ShownRequest;
  readonly shown: Shown | undefined;
  readonly timer: unknown;
}

export class NotificationCenter {
  private readonly bursts = new Map<string, Burst>();
  private readonly bucket: TokenBucket;

  constructor(private readonly ports: NotificationPorts) {
    this.bucket = new TokenBucket(NOTIFICATION_BURST, NOTIFICATION_INTERVAL_MS, ports.now);
  }

  notify(request: ShownRequest): void {
    const key = `${request.origin} ${request.channelId}`;
    const burst = this.bursts.get(key);
    if (burst) {
      burst.count += 1;
      burst.latest = request;
    } else {
      this.present(key, request, 1, undefined);
    }
  }

  /** Clears the timers, as the app quits. */
  stop(): void {
    for (const burst of this.bursts.values()) {
      this.ports.timers.clearTimeout(burst.timer);
    }
    this.bursts.clear();
  }

  private present(key: string, request: ShownRequest, count: number, previous?: Shown) {
    if (!this.bucket.take()) {
      return;
    }
    previous?.close();
    const { origin, channelId, messageId } = request;
    const content = notificationContent(this.ports.locale(), request, count);
    const shown = this.ports.show(content, () => this.ports.open({ origin, channelId, messageId }));
    const timer = this.ports.timers.setTimeout(() => this.settle(key), COALESCE_MS);
    this.bursts.set(key, { count: 0, latest: request, shown, timer });
  }

  /** The interval ended: show what arrived during it, if anything did. */
  private settle(key: string): void {
    const burst = this.bursts.get(key);
    this.bursts.delete(key);
    if (burst && burst.count > 0) {
      this.present(key, burst.latest, burst.count, burst.shown);
    }
  }
}
