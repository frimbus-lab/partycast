// The screen-share part of the voice session: sharing what the person chooses in the main
// process's picker (ADR 0008), and its quality while live.

import type { DesktopApi } from '../../shared/api';
import type { RoomEvents, ScreenShare, VoiceRoom } from './room';
import { SHARE_PRESETS, type ShareQuality, type ShareView, shareAllowed } from './shares';

/** What the share control reads and changes of its voice session. */
export interface ShareHost {
  /** The session's room, if any. */
  room(): VoiceRoom | undefined;
  share(): ShareView;
  setShare(change: Partial<ShareView>): void;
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

  /** Asks the main process's picker what to share, and how well, then shares it. */
  async start(): Promise<void> {
    const room = this.host.room();
    const { allowed, audioAllowed, state } = this.host.share();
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
    this.host.setShare({ quality: picked.quality });
    await this.publish(room, attempt, {
      audio: picked.audio,
      preset: SHARE_PRESETS[picked.quality],
    });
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
        ?.setShareBitrate(SHARE_PRESETS[quality].bitrate)
        .catch((error: unknown) => console.error('Could not change the share quality', error));
    }
  }

  /** What LiveKit reports, for the room's events: the view follows the share as it is. */
  readonly events: Pick<RoomEvents, 'sharing' | 'sources'> = {
    sharing: (sharing) => (sharing ? this.host.setShare({ state: 'on' }) : this.off()),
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
