// The member's microphone in a voice session: open exactly when `microphoneOpen` says,
// one change at a time, following the push-to-talk or push-to-mute key (push-key.ts) and
// letting the key go when the input mode changes. Failing to open it mutes the member.
//
// A watch link's room hears the same microphone (voice.md §8): it is a mirror of this one,
// opened and closed by the same `microphoneOpen`, computed once for both, in the same
// change, in the same order. It opens only once voice's has opened, and closes with it, so
// it is never open while voice's is closed; failing to open it there leaves it closed there
// and changes nothing in voice.

import type { InputMode } from '../../shared/settings';
import { browserClock } from '../connection/browser';
import type { Clock } from '../connection/ports';
import { type KeyChange, PushKey } from './push-key';
import type { VoiceRoom } from './room';
import { microphoneOpen, type VoiceSettingsSource, type VoiceView } from './voice-view';

/** Another room that hears the member's microphone exactly when voice does. */
export interface MicrophoneMirror {
  setMicrophone(enabled: boolean): Promise<void>;
  /** Uses another microphone from now on; a closed one stays closed. */
  switchMicrophone(deviceId: string): Promise<void>;
  /** Unpublishes the microphone altogether. */
  dropMicrophone(): Promise<void>;
}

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
  /** The watch room's microphone, while guests hear it. */
  private mirrored: MicrophoneMirror | undefined;
  /** The microphone voice uses now, `default` for the system's. */
  private deviceId = 'default';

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

  /** The microphone voice uses now; a mirror switches to it too. */
  get device(): string {
    return this.deviceId;
  }

  deviceChanged(deviceId: string): void {
    this.deviceId = deviceId;
    const mirror = this.mirrored;
    if (mirror) {
      this.enqueue(() => mirror.switchMicrophone(deviceId), 'switch the guests’ microphone');
    }
  }

  /**
   * `mirror` follows the microphone from now on, from its state now; the one it replaces
   * drops it after every change already asked of it. `undefined` asks nothing of voice.
   */
  mirror(mirror: MicrophoneMirror | undefined): void {
    const previous = this.mirrored;
    this.mirrored = mirror;
    if (previous && previous !== mirror) {
      this.enqueue(() => previous.dropMicrophone(), 'stop the guests’ microphone');
    }
    if (mirror) {
      this.apply();
    }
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
    const mirror = this.mirrored;
    this.changes = this.changes.then(() =>
      enabled ? this.open(room, mirror) : this.close(room, mirror),
    );
  }

  /**
   * Opens voice's microphone, then the guests' once voice's is open. When voice's cannot
   * open, the guests' is closed rather than asked to open, and the member is muted.
   */
  private async open(room: VoiceRoom, mirror: MicrophoneMirror | undefined): Promise<void> {
    const opened = await room.setMicrophone(true).then(
      () => true,
      (error: unknown) => {
        console.error('Could not open the microphone', error);
        return false;
      },
    );
    await mirror?.setMicrophone(opened).catch((error: unknown) => {
      console.error('Could not change the microphone guests hear', error);
    });
    if (!opened) {
      this.host.failed(room);
    }
  }

  /** Closes both at once: the guests' never waits for voice's. */
  private async close(room: VoiceRoom, mirror: MicrophoneMirror | undefined): Promise<void> {
    await Promise.all([
      room.setMicrophone(false).catch((error: unknown) => {
        console.error('Could not close the microphone', error);
      }),
      mirror?.setMicrophone(false).catch((error: unknown) => {
        console.error('Could not close the microphone guests hear', error);
      }),
    ]);
  }

  /** Runs `change` after every change asked before it. */
  private enqueue(change: () => Promise<void>, what: string): void {
    this.changes = this.changes.then(() =>
      change().catch((error: unknown) => console.error(`Could not ${what}`, error)),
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
