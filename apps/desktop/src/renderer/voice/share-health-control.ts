// Watching the member's own screen share while it is live: its statistics read on a slow
// poll of the session's clock, turned into the one note worth showing (share-health.ts).
// While a watch link is live, the share is encoded and sent a second time for browser
// guests (voice.md §8), and what strains that encode strains the same computer and
// connection: its strains count too.
// The poll runs whether or not anything shows it, so the note is ready when the member
// looks, and the main window is never throttled while hidden (docs/architecture.md).

import { browserClock } from '../connection/browser';
import type { Clock, TimerHandle } from '../connection/ports';
import type { VoiceRoom } from './room';
import { type ShareStrain, StrainNote, strainsOf } from './share-health';

/** How often the share's statistics are read: slow, since a strain must hold for a while. */
export const HEALTH_INTERVAL_MS = 4_000;

export interface HealthHost {
  room(): VoiceRoom | undefined;
  /** The note to show beside the share, or none. */
  setHealth(health: ShareStrain | undefined): void;
  readonly clock?: Clock | undefined;
  /** The stats report of the share's second encode, for a watch link's guests, if any. */
  guestStats?(): Promise<Iterable<unknown> | undefined>;
}

interface Poll {
  readonly note: StrainNote;
  /** What the note says now. */
  shown: ShareStrain | undefined;
  timer: TimerHandle | undefined;
  /** Reading the statistics failed once already; it is not said again for this share. */
  failed: boolean;
}

export class ShareHealthControl {
  private readonly clock: Clock;
  /** The poll of the share being watched, until it stops; each share has its own. */
  private poll: Poll | undefined;

  constructor(private readonly host: HealthHost) {
    this.clock = host.clock ?? browserClock;
  }

  /** Starts watching the live share, once: its first reading comes after one interval. */
  start(): void {
    if (this.poll) {
      return;
    }
    this.poll = { note: new StrainNote(), shown: undefined, timer: undefined, failed: false };
    this.schedule();
  }

  /** Stops watching, and takes the note down. */
  stop(): void {
    if (!this.poll) {
      return;
    }
    if (this.poll.timer !== undefined) {
      this.clock.clearTimeout(this.poll.timer);
    }
    this.poll = undefined;
    this.host.setHealth(undefined);
  }

  private schedule(): void {
    const poll = this.poll;
    if (poll) {
      poll.timer = this.clock.setTimeout(() => void this.read(poll), HEALTH_INTERVAL_MS);
    }
  }

  /** Reads one sample for `poll`, if it is still the share watched, and waits for the next. */
  private async read(poll: Poll): Promise<void> {
    const [report, guests] = await Promise.all([this.report(poll), this.guestReport()]);
    if (poll !== this.poll) {
      return;
    }
    const strains = report ? [...strainsOf(report), ...strainsOf(guests ?? [])] : undefined;
    const shown = strains ? poll.note.next(strains) : poll.shown;
    if (shown !== poll.shown) {
      poll.shown = shown;
      this.host.setHealth(shown);
    }
    this.schedule();
  }

  /** The second encode's stats report, if any; one that cannot be read says nothing. */
  private async guestReport(): Promise<Iterable<unknown> | undefined> {
    try {
      return await (this.host.guestStats?.() ?? Promise.resolve(undefined));
    } catch {
      return undefined;
    }
  }

  /** The share's stats report; `undefined` when it could not be read, said once a share. */
  private async report(poll: Poll): Promise<Iterable<unknown> | undefined> {
    try {
      return await (this.host.room()?.shareStats() ?? Promise.resolve(undefined));
    } catch (error) {
      if (!poll.failed) {
        poll.failed = true;
        console.error('Could not read the share’s statistics', error);
      }
      return undefined;
    }
  }
}
