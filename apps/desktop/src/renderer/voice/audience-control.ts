// The audience of a voice session (voice.md §7): as a viewer, telling the sharers watched
// what the member watches, whenever that changes and when asked; as a sharer, asking
// everyone when the share starts, and keeping who says they watch it. A new room starts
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

export class AudienceControl {
  private book = new AudienceBook();
  /** The sharers last told what the member watches. */
  private told: readonly string[] = [];
  private room: VoiceRoom | undefined;

  constructor(private readonly host: AudienceHost) {}

  /** Tells the sharers watched, before and now, what the member watches, if it changed. */
  watched(): void {
    this.fresh();
    const now = sharersWatched(this.host.watch());
    if (now.join() !== this.told.join()) {
      this.send({ type: 'watch-state', watching: now }, [...new Set([...this.told, ...now])]);
      this.told = now;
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
    this.host.setAudience([]);
  }

  /** The room connected again: says again what the member watches, and asks again. */
  resync(): void {
    if (this.told.length > 0) {
      this.send({ type: 'watch-state', watching: this.told }, this.told);
    }
    if (this.host.sharing()) {
      this.send({ type: 'sync-request' }, undefined);
    }
  }

  readonly events: Pick<RoomEvents, 'data' | 'departed'> = {
    data: (from, payload) => this.received(from, payload),
    departed: (identity) => {
      this.book.forget(identity);
      this.publish();
    },
  };

  private received(from: string, payload: Uint8Array): void {
    this.fresh();
    const message = decodeAudience(payload);
    if (message?.type === 'sync-request') {
      this.send({ type: 'watch-state', watching: this.told }, [from]);
    } else if (message) {
      this.book.record(from, message.watching);
      this.publish();
    }
  }

  /** Who watches the member's share now, while it is live. */
  private publish(): void {
    const room = this.host.room();
    const viewers = room && this.host.sharing() ? this.book.watching(room.identity()) : [];
    this.host.setAudience([...memberIds(viewers)].sort((a, b) => a - b));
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
    }
  }
}

/** The identities of the members whose screen share is watched. */
function sharersWatched(watch: WatchView): string[] {
  return watch.watching
    .map(parseVideoKey)
    .filter(({ kind }) => kind === 'screen')
    .map(({ memberId }) => String(memberId));
}
