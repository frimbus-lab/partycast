// The push-to-talk key, and the same key in push-to-mute (voice-session.ts). In
// push-to-talk the microphone stays open for the release delay after the key goes up, and
// pressing it again in that time keeps it open; in push-to-mute the key mutes exactly
// while it is held, and stays muted if PartyCast stops seeing the key while it is held,
// until the key is next seen going up. A pending close happens at once, without its
// timer, when the member mutes, leaves or changes mode.

import type { InputMode } from '../../shared/settings';
import type { Clock, TimerHandle } from '../connection/ports';
import type { KeyMuting, VoiceView } from './voice-view';

/** What the key changes in the voice view. */
export type KeyChange = Partial<Pick<VoiceView, 'talking' | 'keyMuting'>>;

export interface PushKeyHost {
  readonly clock: Clock;
  mode(): InputMode;
  /** How long the microphone stays open after the key goes up now, in milliseconds. */
  releaseDelay(): number;
  talking(): boolean;
  keyMuting(): KeyMuting;
  change(change: KeyChange): void;
}

export class PushKey {
  /** The close waiting for the release delay to end, if any. */
  private pending: TimerHandle | undefined;

  constructor(private readonly host: PushKeyHost) {}

  /** The key went down or up. */
  press(down: boolean): void {
    const mode = this.host.mode();
    if (mode === 'pushToMute') {
      this.host.change({ keyMuting: down && 'held' });
    } else if (mode === 'pushToTalk') {
      this.talk(down);
    }
  }

  /**
   * The key can no longer be seen going up: the window lost focus, or the key changed.
   * Push-to-talk lets it go, through the delay; push-to-mute keeps a mute held, latched.
   */
  lost(): void {
    if (this.host.mode() === 'pushToTalk') {
      this.talk(false);
    } else if (this.host.keyMuting() === 'held') {
      this.host.change({ keyMuting: 'latched' });
    }
  }

  /** A pending close happens now; a key held stays held. */
  closeNow(): void {
    if (this.pending !== undefined) {
      this.cancel();
      this.host.change({ talking: false });
    }
  }

  /** The mode changed: the key is let go in every mode, at once. */
  reset(): void {
    this.cancel();
    this.host.change({ talking: false, keyMuting: false });
  }

  /** Stops the pending close, if any, without closing. */
  cancel(): void {
    if (this.pending !== undefined) {
      this.host.clock.clearTimeout(this.pending);
      this.pending = undefined;
    }
  }

  private talk(down: boolean): void {
    if (down) {
      this.cancel();
      this.host.change({ talking: true });
      return;
    }
    if (!this.host.talking() || this.pending !== undefined) {
      return;
    }
    const delay = this.host.releaseDelay();
    if (delay <= 0) {
      this.host.change({ talking: false });
      return;
    }
    this.pending = this.host.clock.setTimeout(() => {
      this.pending = undefined;
      this.host.change({ talking: false });
    }, delay);
  }
}
