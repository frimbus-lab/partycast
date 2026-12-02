// The sound of one application, published with the member's share (ADR 0027): started
// once the share's picture is live, published as the share's audio track, and taken down
// with the share. When it cannot start, or stops on its own, the share goes on with its
// picture alone and says why; it never falls back to the whole computer's sound, which
// the person did not choose.

import type { AppSoundFailure, AppSoundPort } from './app-audio/app-sound';
import type { VoiceRoom } from './room';
import type { ShareView } from './shares';
import type { VoiceProblem } from './voice-view';

export interface ShareSoundHost {
  room(): VoiceRoom | undefined;
  setShare(change: Partial<ShareView>): void;
  problem(problem: VoiceProblem): void;
}

export class ShareSound {
  /** The sound was asked for and not stopped since; its failures are this share's. */
  private wanted = false;

  constructor(
    private readonly host: ShareSoundHost,
    private readonly sound: AppSoundPort,
  ) {
    sound.onStatus((status) => {
      if (status.state === 'failed' && this.wanted) {
        this.lost(status.reason);
      }
    });
  }

  /**
   * Starts the sound of `app`, the window just shared in `room`, while `current` says
   * the share is still the one it was started for.
   */
  async start(room: VoiceRoom, app: string, current: () => boolean): Promise<void> {
    this.wanted = true;
    const started = await this.sound.start();
    if (!current() || !this.wanted) {
      return;
    }
    if (!started.ok) {
      this.fallBack(started.reason);
      return;
    }
    try {
      await room.setShareSound(started.track);
    } catch (error) {
      console.error('Could not publish the application sound', error);
      this.fallBack('crashed');
      return;
    }
    if (current() && this.wanted) {
      this.host.setShare({ audio: 'app', app });
    }
  }

  /** Stops the sound, if one was asked for; the share's end takes its track down. */
  stop(): void {
    if (this.wanted) {
      this.wanted = false;
      this.sound.stop();
    }
  }

  /** The sound stopped while live: the track goes, the picture stays. */
  private lost(reason: AppSoundFailure): void {
    this.host
      .room()
      ?.setShareSound(undefined)
      .catch((error: unknown) => console.error('Could not stop the application sound', error));
    this.fallBack(reason);
  }

  private fallBack(reason: AppSoundFailure): void {
    this.stop();
    this.host.setShare({ audio: 'none', app: undefined });
    this.host.problem({ appAudio: reason });
  }
}
