// Watching others' videos in a voice session, screen shares and cameras alike: which are
// published, which the member watches, the one focused, and showing each in an element.

import { memberIds } from './identities';
import type { RoomEvents, VoiceRoom } from './room';
import {
  parseVideoKey,
  type VideoKind,
  type WatchView,
  withAvailable,
  withFocus,
  withWatching,
} from './videos';

/** What the watch control reads and changes of its voice session. */
export interface WatchHost {
  room(): VoiceRoom | undefined;
  watch(): WatchView;
  setWatch(watch: WatchView): void;
}

export class WatchControl {
  constructor(private readonly host: WatchHost) {}

  watch(key: string, on: boolean): void {
    this.host.setWatch(withWatching(this.host.watch(), key, on));
  }

  stopWatching(): void {
    this.host.setWatch({ ...this.host.watch(), watching: [], focused: undefined });
  }

  focus(key: string | undefined): void {
    this.host.setWatch(withFocus(this.host.watch(), key));
  }

  /** Shows the video `key` names in `element` while watched; returns how to stop. */
  show(key: string, element: HTMLVideoElement): () => void {
    const { kind, memberId } = parseVideoKey(key);
    return this.host.room()?.watchVideo(String(memberId), kind, element) ?? (() => undefined);
  }

  /** What LiveKit reports of others' videos, for the room's events. */
  readonly events: Pick<RoomEvents, 'shares' | 'cameras'> = {
    shares: (identities) => this.available('screen', identities),
    cameras: (identities) => this.available('camera', identities),
  };

  private available(kind: VideoKind, identities: readonly string[]): void {
    this.host.setWatch(withAvailable(this.host.watch(), kind, memberIds(identities)));
  }
}
