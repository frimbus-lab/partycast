// The screen-share part of the voice session: sharing what the person chooses in the main
// process's picker (ADR 0008), its quality while live, and watching others' shares.

import type { DesktopApi } from '../../shared/api';
import { memberIds } from './identities';
import type { RoomEvents, ScreenShare, VoiceRoom } from './room';
import {
  SHARE_BITRATES,
  type ShareQuality,
  type ShareView,
  shareAllowed,
  type WatchView,
  withFocus,
  withSharing,
  withWatching,
} from './shares';

/** What the share control reads and changes of its voice session. */
export interface ShareHost {
  /** The session's room, if any. */
  room(): VoiceRoom | undefined;
  share(): ShareView;
  watch(): WatchView;
  setShare(change: Partial<ShareView>): void;
  setWatch(watch: WatchView): void;
  /** Shows why the share did not start. */
  problem(problem: 'share' | 'nothingToShare'): void;
}

export type CapturePort = Pick<DesktopApi['capture'], 'pick' | 'cancel'>;

export class ShareControl {
  /** Each start, stop and room change is a new attempt; a start's later steps check theirs. */
  private attempt = 0;

  constructor(
    private readonly host: ShareHost,
    private readonly capture: CapturePort,
  ) {}

  /** Asks the main process's picker what to share, then shares it. */
  async start(): Promise<void> {
    const room = this.host.room();
    const { allowed, audioAllowed, state, quality } = this.host.share();
    if (!room || !allowed || state !== 'off') {
      return;
    }
    const attempt = ++this.attempt;
    this.host.setShare({ state: 'starting' });
    const picked = await this.pick(audioAllowed);
    if (attempt !== this.attempt) {
      return;
    }
    if (!picked.ok) {
      this.off();
      if (picked.reason === 'unavailable') {
        this.host.problem('nothingToShare');
      }
      return;
    }
    await this.publish(room, attempt, { audio: picked.audio, bitrate: SHARE_BITRATES[quality] });
  }

  /** Stops the share, or the start in progress, closing its picker. */
  async stop(): Promise<void> {
    const room = this.host.room();
    this.abandon();
    this.off();
    await room
      ?.setScreenShare(undefined)
      .catch((error: unknown) => console.error('Could not stop sharing', error));
  }

  /** Drops a start in progress, closing its picker: the share stopped, or voice ended. */
  abandon(): void {
    this.attempt += 1;
    if (this.host.share().state === 'starting') {
      this.capture.cancel().catch((error: unknown) => {
        console.error('Could not close the share picker', error);
      });
    }
  }

  /** Changes the quality, and the live share's bitrate. */
  setQuality(quality: ShareQuality): void {
    this.host.setShare({ quality });
    if (this.host.share().state === 'on') {
      this.host
        .room()
        ?.setShareBitrate(SHARE_BITRATES[quality])
        .catch((error: unknown) => console.error('Could not change the share quality', error));
    }
  }

  watch(memberId: number, on: boolean): void {
    this.host.setWatch(withWatching(this.host.watch(), memberId, on));
  }

  stopWatching(): void {
    this.host.setWatch({ ...this.host.watch(), watching: [], focused: undefined });
  }

  focus(memberId: number | undefined): void {
    this.host.setWatch(withFocus(this.host.watch(), memberId));
  }

  /** Shows `memberId`'s share in `video` while watched; returns how to stop. */
  show(memberId: number, video: HTMLVideoElement): () => void {
    return this.host.room()?.watchShare(String(memberId), video) ?? (() => undefined);
  }

  /** What LiveKit reports, for the room's events: the view follows the share as it is. */
  readonly events: Pick<RoomEvents, 'sharing' | 'shares' | 'sources'> = {
    sharing: (sharing) => (sharing ? this.host.setShare({ state: 'on' }) : this.off()),
    shares: (identities) =>
      this.host.setWatch(withSharing(this.host.watch(), memberIds(identities))),
    sources: (sources) => this.host.setShare(shareAllowed({ sources: [...sources] })),
  };

  private off(): void {
    this.host.setShare({ state: 'off', audio: false });
  }

  private async pick(audio: boolean) {
    try {
      return await this.capture.pick({ audio });
    } catch (error) {
      console.error('Could not open the share picker', error);
      return { ok: false, reason: 'cancelled' } as const;
    }
  }

  /** Publishes the choice; one whose attempt was dropped meanwhile is taken down again. */
  private async publish(room: VoiceRoom, attempt: number, share: ScreenShare) {
    try {
      await room.setScreenShare(share);
    } catch (error) {
      console.error('Could not share the screen', error);
      if (attempt === this.attempt) {
        this.off();
        this.host.problem('share');
      }
      return;
    }
    if (attempt !== this.attempt) {
      await room
        .setScreenShare(undefined)
        .catch((error: unknown) => console.error('Could not stop sharing', error));
      return;
    }
    this.host.setShare({ state: 'on', audio: share.audio });
  }
}
