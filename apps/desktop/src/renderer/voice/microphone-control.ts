// The member's microphone in a voice session: open exactly when `microphoneOpen` says,
// one change at a time, following the push-to-talk or push-to-mute key (push-key.ts) and
// letting the key go when the input mode changes. Failing to open it mutes the member.

import type { InputMode } from '../../shared/settings';
import { browserClock } from '../connection/browser';
import type { Clock } from '../connection/ports';
import { type KeyChange, PushKey } from './push-key';
import type { VoiceRoom } from './room';
import { microphoneOpen, type VoiceSettingsSource, type VoiceView } from './voice-view';

/** What the microphone control reads and changes of its voice session. */
export interface MicrophoneHost {
  readonly settings: VoiceSettingsSource;
  readonly clock?: Clock | undefined;
  room(): VoiceRoom | undefined;
  view(): VoiceView;
  set(change: KeyChange): void;
  /** The microphone could not be opened in `room`. */
  failed(room: VoiceRoom): void;
}

export class MicrophoneControl {
  private readonly key: PushKey;
  /** The input mode last seen, to let the key go when it changes. */
  private inputMode: InputMode;
  private changes: Promise<void> = Promise.resolve();

  constructor(private readonly host: MicrophoneHost) {
    const voice = () => host.settings.get().voice;
    this.inputMode = voice().inputMode;
    this.key = new PushKey({
      clock: host.clock ?? browserClock,
      mode: () => voice().inputMode,
      // Out of voice nothing is open, so nothing waits to close.
      releaseDelay: () => (host.room() ? voice().releaseDelay : 0),
      talking: () => host.view().talking,
      keyMuting: () => host.view().keyMuting,
      change: (change) => this.keyChanged(change),
    });
  }

  /** The push-to-talk key, which mutes in push-to-mute, went down or up. */
  press(down: boolean): void {
    this.key.press(down);
  }

  /** PartyCast can no longer see the key go up: it lost focus, or the key changed. */
  keyLost(): void {
    this.key.lost();
  }

  /** The member muted, deafened or left: a close the key left pending happens now. */
  closeNow(): void {
    this.key.closeNow();
  }

  /** Voice ended: nothing waits to close, and the room is no longer told anything. */
  end(): void {
    this.key.cancel();
  }

  settingsChanged(): void {
    const { inputMode } = this.host.settings.get().voice;
    if (inputMode !== this.inputMode) {
      this.inputMode = inputMode;
      this.key.reset();
    }
    this.apply();
  }

  /** Opens or closes the microphone, one change at a time. */
  apply(): void {
    const room = this.host.room();
    if (!room) {
      return;
    }
    const enabled = microphoneOpen(this.host.view(), this.host.settings.get().voice.inputMode);
    this.changes = this.changes.then(() =>
      room.setMicrophone(enabled).catch((error: unknown) => {
        console.error(`Could not ${enabled ? 'open' : 'close'} the microphone`, error);
        if (enabled) {
          this.host.failed(room);
        }
      }),
    );
  }

  private keyChanged(change: KeyChange): void {
    const view = this.host.view();
    const { talking, keyMuting } = { ...view, ...change };
    if (talking !== view.talking || keyMuting !== view.keyMuting) {
      this.host.set({ talking, keyMuting });
      this.apply();
    }
  }
}
