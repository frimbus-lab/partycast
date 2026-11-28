// The microphone, speakers and camera a voice session uses: the ones chosen in the
// settings when they are connected, found by id or label (shared/devices.ts), and the
// system's default otherwise. An unplugged microphone or speaker falls back to the
// default during a call; an unplugged camera turns off (camera-control.ts).

import { type DeviceKind, type RememberedDevice, resolveDevice } from '../../shared/devices';
import type { Settings } from '../../shared/settings';
import type { ListedDevice } from '../devices/media';
import type { RoomDevices } from './room';

/** The id the media layer takes for the system's default device. */
export const SYSTEM_DEFAULT = 'default';

function deviceFor(
  kind: DeviceKind,
  choice: RememberedDevice | null,
  listed: readonly ListedDevice[],
): string {
  const resolution = resolveDevice(
    choice,
    listed.filter((device) => device.kind === kind),
  );
  return resolution.via === 'id' || resolution.via === 'label'
    ? resolution.device.deviceId
    : SYSTEM_DEFAULT;
}

/** The devices to use now, given the settings and the devices connected. */
export function roomDevices(settings: Settings, listed: readonly ListedDevice[]): RoomDevices {
  return {
    microphone: deviceFor('microphone', settings.devices.microphone, listed),
    speaker: deviceFor('speaker', settings.devices.speaker, listed),
  };
}

/** The camera to turn on now, given the settings and the devices connected. */
export function cameraDevice(settings: Settings, listed: readonly ListedDevice[]): string {
  return deviceFor('camera', settings.devices.camera, listed);
}
