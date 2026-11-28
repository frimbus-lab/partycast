// The member's camera in a voice session (ADR 0008): on only after they turn it on, and
// off, with the device released, when they turn it off, leave, lose the permission, voice
// reconnects, or the camera goes away. A camera that goes away is not replaced by another.

import type { VoiceToken } from '@partycast/protocol';

import { SYSTEM_DEFAULT } from './devices';
import type { RoomEvents, VoiceRoom } from './room';
import { mayPublish } from './sources';

export interface CameraView {
  /** The token lets the member publish a camera (voice.md §2, sources). */
  readonly allowed: boolean;
  /**
   * `starting` from the click until the camera is published; `stopping` from turning it
   * off until the device is released, which may wait for a start still opening it.
   */
  readonly state: 'off' | 'starting' | 'on' | 'stopping';
}

export const NO_CAMERA: CameraView = { allowed: false, state: 'off' };

/** Whether a token lets the member turn on their camera. */
export const cameraAllowed = (token: Pick<VoiceToken, 'sources'>) => mayPublish(token, 'camera');

/** Why the camera turned off without the member turning it off. */
export type CameraProblem =
  /** It could not be opened: refused, missing, or in use. */
  | 'camera'
  /** It was unplugged, or taken by the system. */
  | 'cameraGone'
  /** Voice reconnected; the camera waits for the member to turn it on again. */
  | 'cameraPaused';

/** What the camera control reads and changes of its voice session. */
export interface CameraHost {
  room(): VoiceRoom | undefined;
  camera(): CameraView;
  setCamera(change: Partial<CameraView>): void;
  problem(problem: CameraProblem): void;
  /** The camera came on: devices chosen while it was starting can be followed now. */
  opened(): void;
}

export class CameraControl {
  /** Each start, stop and room change is a new attempt; a start's later steps check theirs. */
  private attempt = 0;
  /** The device the camera is on with. */
  private device: string | undefined;

  constructor(private readonly host: CameraHost) {}

  /** Turns the camera on with `deviceId`, after the member's click. */
  async start(deviceId: string): Promise<void> {
    const room = this.host.room();
    const { allowed, state } = this.host.camera();
    if (!room || !allowed || state !== 'off') {
      return;
    }
    const attempt = ++this.attempt;
    this.host.setCamera({ state: 'starting' });
    await this.open(room, attempt, deviceId);
  }

  /**
   * Turns the camera off, releasing the device; `problem` says why, when it is not the
   * member. The view says `stopping` until the device is released.
   */
  async stop(problem?: CameraProblem): Promise<void> {
    const room = this.host.room();
    const { state } = this.host.camera();
    const attempt = ++this.attempt;
    this.device = undefined;
    if (state === 'off') {
      return;
    }
    this.host.setCamera({ state: 'stopping' });
    // Already stopping by the member's own hand: what else happened is no news to them.
    if (problem && state !== 'stopping') {
      this.host.problem(problem);
    }
    await this.close(room);
    if (attempt === this.attempt) {
      this.host.setCamera({ state: 'off' });
    }
  }

  /** Drops the camera's state for a room that ended; the room stops its tracks itself. */
  abandon(): void {
    this.attempt += 1;
    this.device = undefined;
    this.host.setCamera({ state: 'off' });
  }

  /**
   * Follows the devices: the camera turns off when its device is gone, and moves to the
   * one the settings now choose.
   */
  follow(deviceId: string, listed: readonly string[]): void {
    const { device } = this;
    const room = this.host.room();
    if (this.host.camera().state !== 'on' || device === undefined || !room) {
      return;
    }
    if (device !== SYSTEM_DEFAULT && !listed.includes(device)) {
      void this.stop('cameraGone');
    } else if (deviceId !== device) {
      // The target is recorded at once: the same change reported again is no new switch.
      this.device = deviceId;
      void this.open(room, ++this.attempt, deviceId);
    }
  }

  /** What LiveKit reports, for the room's events. */
  readonly events: Pick<RoomEvents, 'cameraLost'> & { sources: RoomEvents['sources'] } = {
    cameraLost: () => void this.stop('cameraGone'),
    sources: (sources) => {
      const allowed = mayPublish({ sources: [...sources] }, 'camera');
      this.host.setCamera({ allowed });
      if (!allowed) {
        void this.stop();
      }
    },
  };

  /**
   * Opens the camera on `deviceId`, or moves it there. An attempt overtaken meanwhile
   * changes nothing: what overtook it, a stop or another switch, sets the room's camera
   * after it. One that fails turns the camera off, releasing whatever is open.
   */
  private async open(room: VoiceRoom, attempt: number, deviceId: string): Promise<void> {
    try {
      await room.setCamera(deviceId);
    } catch (error) {
      console.error('Could not turn on the camera', error);
      if (attempt === this.attempt) {
        this.abandon();
        this.host.problem('camera');
        await this.close(room);
      }
      return;
    }
    if (attempt === this.attempt) {
      this.device = deviceId;
      this.host.setCamera({ state: 'on' });
      this.host.opened();
    }
  }

  private async close(room: VoiceRoom | undefined): Promise<void> {
    await room
      ?.setCamera(undefined)
      .catch((error: unknown) => console.error('Could not turn off the camera', error));
  }
}
