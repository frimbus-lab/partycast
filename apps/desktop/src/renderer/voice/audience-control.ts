// The audience of a voice session (voice.md §7): as a viewer, telling each sharer whether
// the member watches its share, and nothing more, whenever that changes and when a member
// sharing a screen asks; as a sharer, asking everyone when the share starts and each
// participant who joins during it, and keeping who says they watch it. A new room starts
// it afresh. Messages that cannot be sent are logged: the next change repairs them.

import { AudienceBook, type AudienceMessage, decodeAudience, encodeAudience } from './audience';
import { memberIds } from './identities';
import type { RoomEvents, VoiceRoom } from './room';
import { parseVideoKey, type WatchView } from './videos';

export interface AudienceHost {
  room(): VoiceRoom | undefined;
  watch(): WatchView;
  /** The member's own screen share is live. */
  sharing(): boolean;
  setAudience(audience: readonly number[]): void;
}

/** How often a viewer answers one sharer's `sync-request`, at most. */
export const ANSWER_EVERY_MS = 1000;

export class AudienceControl {
  private book = new AudienceBook();
  /** The sharers the member watches, as last told. */
  private told: readonly string[] = [];
  /** When each sharer's `sync-request` was last answered. */
  private answered = new Map<string, number>();
  private room: VoiceRoom | undefined;

  constructor(
    private readonly host: AudienceHost,
    private readonly now: () => number = Date.now,
  ) {}

  /** Tells each sharer watched before or now, whose answer changed, whether it is watched. */
  watched(): void {
    this.fresh();
    const now = sharersWatched(this.host.watch());
    const changed = [
      ...this.told.filter((sharer) => !now.includes(sharer)),
      ...now.filter((sharer) => !this.told.includes(sharer)),
    ];
    this.told = now;
    for (const sharer of changed) {
      this.tell(sharer);
    }
  }

  /** The member's share started, so everyone is asked, or ended, so nobody watches it. */
  sharing(on: boolean): void {
    this.fresh();
    if (on) {
      this.send({ type: 'sync-request' }, undefined);
      return;
    }
    this.book.clear();
    this.show([]);
  }

  /** The room connected again: tells the sharers watched again, and asks again. */
  resync(): void {
    for (const sharer of this.told) {
      this.tell(sharer);
    }
    if (this.host.sharing()) {
      this.send({ type: 'sync-request' }, undefined);
    }
  }

  readonly events: Pick<RoomEvents, 'data' | 'arrived' | 'departed'> = {
    data: (from, payload) => this.received(from, payload),
    // LiveKit can deliver a newcomer's first message before it says who joined, and then
    // it does not name the sender, so that message is not heard: the newcomer is asked.
    arrived: (identity) => {
      this.fresh();
      if (this.host.sharing()) {
        this.send({ type: 'sync-request' }, [identity]);
      }
    },
    departed: (identity) => {
      this.book.forget(identity);
      this.publish();
    },
  };

  private received(from: string, payload: Uint8Array): void {
    this.fresh();
    const message = decodeAudience(payload);
    if (message?.type === 'sync-request') {
      this.answer(from);
    } else if (message) {
      this.book.record(from, message.watching);
      this.publish();
    }
  }

  /** Answers a member sharing a screen now, once a second at most; anyone else, never. */
  private answer(sharer: string): void {
    const at = this.now();
    const last = this.answered.get(sharer) ?? Number.NEGATIVE_INFINITY;
    if (sharersAvailable(this.host.watch()).includes(sharer) && at - last >= ANSWER_EVERY_MS) {
      this.answered.set(sharer, at);
      this.tell(sharer);
    }
  }

  /** Tells `sharer` whether the member watches its share, and nothing of any other. */
  private tell(sharer: string): void {
    const watching = this.told.includes(sharer) ? [sharer] : [];
    this.send({ type: 'watch-state', watching }, [sharer]);
  }

  /** Who watches the member's share now, while it is live. */
  private publish(): void {
    const room = this.host.room();
    const viewers = room && this.host.sharing() ? this.book.watching(room.identity()) : [];
    this.show([...memberIds(viewers)].sort((a, b) => a - b));
  }

  /** Shows `audience`, unless it is already shown: each change redraws the voice view. */
  private show(audience: readonly number[]): void {
    if (audience.join() !== this.host.watch().audience.join()) {
      this.host.setAudience(audience);
    }
  }

  private send(message: AudienceMessage, to: readonly string[] | undefined): void {
    this.host
      .room()
      ?.sendData(encodeAudience(message), to)
      .catch((error: unknown) => console.error('Could not tell who watches', error));
  }

  /** Forgets what an earlier room knew. */
  private fresh(): void {
    const room = this.host.room();
    if (room !== this.room) {
      this.room = room;
      this.book = new AudienceBook();
      this.told = [];
      this.answered = new Map();
    }
  }
}

/**
 * The identities of the members whose screen share is watched and published: one waiting
 * for its sharer to come back is not watched until it does, and is told so then.
 */
const sharersWatched = (watch: WatchView) =>
  sharers(watch.watching.filter((key) => watch.available.has(key)));

/** The identities of the members sharing a screen. */
const sharersAvailable = (watch: WatchView) => sharers(watch.available);

function sharers(keys: Iterable<string>): string[] {
  return [...keys]
    .map(parseVideoKey)
    .filter(({ kind }) => kind === 'screen')
    .map(({ memberId }) => String(memberId));
}
