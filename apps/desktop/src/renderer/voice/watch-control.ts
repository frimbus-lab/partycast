// Watching others' videos in a voice session, screen shares and cameras alike: which are
// published, which the member watches (at most four), the one focused, the one in full
// screen, each share's sound, and showing each in an element (ADR 0018); and, through
// the audience control, who watches the member's own share (ADR 0020).

import { AudienceControl } from './audience-control';
import { memberIds } from './identities';
import type { RoomEvents, VoiceRoom } from './room';
import { StreamMeter, type StreamStats } from './stream-stats';
import {
  gainOf,
  parseVideoKey,
  type StreamAudio,
  streamAudio,
  type VideoKind,
  type WatchView,
  withAudible,
  withAudio,
  withAvailable,
  withFocus,
  withFullscreen,
  withPublished,
  withWatching,
} from './videos';

/** What the watch control reads and changes of its voice session. */
export interface WatchHost {
  room(): VoiceRoom | undefined;
  watch(): WatchView;
  setWatch(watch: WatchView): void;
  /** Voice is reconnecting, so LiveKit's reports of who publishes are passing. */
  reconnecting(): boolean;
  /** The member's own screen share is live. */
  sharing(): boolean;
}

export class WatchControl {
  private meter = new StreamMeter();
  /** The room `meter` measures; another room starts it afresh. */
  private measured: VoiceRoom | undefined;

  /** Who watches the member's share, and telling sharers what the member watches. */
  readonly audience: AudienceControl;

  constructor(private readonly host: WatchHost) {
    this.audience = new AudienceControl({
      room: () => host.room(),
      watch: () => host.watch(),
      sharing: () => host.sharing(),
      setAudience: (audience) => host.setWatch({ ...host.watch(), audience }),
    });
  }

  /** Watches a video or stops; returns whether it is watched now (a fifth is refused). */
  watch(key: string, on: boolean): boolean {
    const next = withWatching(this.host.watch(), key, on);
    this.change(next);
    return next.watching.includes(key);
  }

  focus(key: string | undefined): void {
    this.change(withFocus(this.host.watch(), key));
  }

  /** Mutes, unmutes or changes the volume of a watched share; plays it so at once. */
  setAudio(key: string, change: Partial<StreamAudio>): void {
    this.change(withAudio(this.host.watch(), key, change));
  }

  /** Follows the document: which watched video is in full screen, if any. */
  setFullscreen(key: string | undefined): void {
    this.change(withFullscreen(this.host.watch(), key));
  }

  dismissRefusal(): void {
    this.host.setWatch({ ...this.host.watch(), refused: false });
  }

  /** Hides or shows the preview of the member's own screen share. */
  setPreviewHidden(previewHidden: boolean): void {
    this.host.setWatch({ ...this.host.watch(), previewHidden });
  }

  /** Shows the video `key` names in `element` while watched; returns how to stop. */
  show(key: string, element: HTMLVideoElement): () => void {
    const { kind, memberId } = parseVideoKey(key);
    return this.host.room()?.watchVideo(String(memberId), kind, element) ?? (() => undefined);
  }

  /** Measures the videos shown now, for their statistics and the downlink warning. */
  async measure(): Promise<StreamStats> {
    const room = this.host.room();
    if (room !== this.measured) {
      this.measured = room;
      this.meter = new StreamMeter();
    }
    return this.meter.measure(room ? await room.videoStats() : new Map());
  }

  /** What LiveKit reports of others' videos, for the room's events. */
  readonly events: Pick<RoomEvents, 'shares' | 'cameras' | 'audible' | 'data' | 'departed'> = {
    shares: (identities) => this.available('screen', identities),
    cameras: (identities) => this.available('camera', identities),
    audible: (identities) => this.change(withAudible(this.host.watch(), memberIds(identities))),
    data: (from, payload) => this.audience.events.data(from, payload),
    departed: (identity) => this.audience.events.departed(identity),
  };

  /**
   * Voice connected again, a microtask later, since LiveKit says so before it sends the
   * publications it held back meanwhile: stops watching what is no longer published, and
   * tells the audience again (voice.md §7).
   */
  settled(): void {
    queueMicrotask(() => {
      this.change(withPublished(this.host.watch()));
      this.audience.resync();
    });
  }

  private available(kind: VideoKind, identities: readonly string[]): void {
    const ids = memberIds(identities);
    this.change(withAvailable(this.host.watch(), kind, ids, this.host.reconnecting()));
  }

  /** Sets the view, and plays each share whose sound changed at its new gain. */
  private change(next: WatchView): void {
    const before = this.host.watch();
    this.host.setWatch(next);
    this.audience.watched();
    const room = this.host.room();
    const keys = new Set([...before.audio.keys(), ...next.audio.keys()]);
    for (const key of keys) {
      const gain = gainOf(streamAudio(next, key));
      if (room && gain !== gainOf(streamAudio(before, key))) {
        room.setStreamVolume(String(parseVideoKey(key).memberId), gain);
      }
    }
  }
}
