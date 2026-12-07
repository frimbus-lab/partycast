// A voice session following its devices (voice-session.ts): when the settings or the
// connected devices change, the room switches to the microphone and speakers they now
// give, the camera follows its own rule (camera-control.ts), and a watch link's room
// switches microphone with voice (microphone-control.ts).

import type { ListedDevice, MediaPort } from '../devices/media';
import type { CameraControl } from './camera-control';
import { cameraDevice, roomDevices } from './devices';
import type { MicrophoneControl } from './microphone-control';
import type { RoomDevices, VoiceRoom } from './room';
import type { VoiceSettingsSource } from './voice-view';

export interface DeviceHost {
  readonly media: MediaPort;
  readonly settings: VoiceSettingsSource;
  readonly camera: CameraControl;
  readonly microphone: MicrophoneControl;
  room(): VoiceRoom | undefined;
}

export class DeviceFollower {
  /** The devices the room uses now, while there is one. */
  private devices: RoomDevices | undefined;

  constructor(private readonly host: DeviceHost) {}

  /** The devices a room starts with, given the settings and the devices connected. */
  async start(): Promise<RoomDevices> {
    const devices = roomDevices(this.host.settings.get(), (await this.list()) ?? []);
    this.devices = devices;
    this.host.microphone.deviceChanged(devices.microphone);
    return devices;
  }

  /** Voice ended: nothing is followed until the next room starts. */
  stop(): void {
    this.devices = undefined;
  }

  /** Switches to the devices the settings and the connected devices now give. */
  async follow(): Promise<void> {
    const room = this.host.room();
    if (!room || !this.devices) {
      return;
    }
    const known = await this.list();
    const settings = this.host.settings.get();
    const next = roomDevices(settings, known ?? []);
    // A listing that failed says nothing about the camera: it is not unplugged.
    if (room === this.host.room() && known) {
      const cameras = known.filter((device) => device.kind === 'camera');
      this.host.camera.follow(
        cameraDevice(settings, known),
        cameras.map((d) => d.deviceId),
      );
    }
    for (const kind of ['microphone', 'speaker'] as const) {
      await this.switchTo(room, kind, next[kind]);
    }
  }

  private async switchTo(room: VoiceRoom, kind: keyof RoomDevices, deviceId: string) {
    if (room !== this.host.room() || !this.devices || deviceId === this.devices[kind]) {
      return;
    }
    this.devices = { ...this.devices, [kind]: deviceId };
    if (kind === 'microphone') {
      this.host.microphone.deviceChanged(deviceId);
    }
    await room.switchDevice(kind, deviceId).catch((error: unknown) => {
      console.error(`Could not switch the ${kind}`, error);
    });
  }

  /** The devices connected, or `undefined` when they could not be listed. */
  async list(): Promise<readonly ListedDevice[] | undefined> {
    try {
      return await this.host.media.list();
    } catch (error) {
      console.error('Could not list the media devices', error);
      return undefined;
    }
  }
}
