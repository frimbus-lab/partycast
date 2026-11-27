// The microphone, speakers and camera this device uses (ADR 0011): each is "System
// default", which follows the operating system and is the default, or a device the
// person chose, remembered by its id and label. A chosen device that disappears is found
// again by its label; failing that, the system default is used and the settings say so.

export const DEVICE_KINDS = ['microphone', 'speaker', 'camera'] as const;

export type DeviceKind = (typeof DEVICE_KINDS)[number];

/** The browser's name for each kind, as `MediaDeviceInfo.kind` reports it. */
export const MEDIA_KINDS: Readonly<
  Record<DeviceKind, 'audioinput' | 'audiooutput' | 'videoinput'>
> = {
  microphone: 'audioinput',
  speaker: 'audiooutput',
  camera: 'videoinput',
};

export interface RememberedDevice {
  readonly id: string;
  readonly label: string;
}

/** `null` is "System default". */
export type DeviceSettings = { readonly [K in DeviceKind]: RememberedDevice | null };

export const DEFAULT_DEVICES: DeviceSettings = { microphone: null, speaker: null, camera: null };

/** Device ids are opaque, but bounded; labels are text shown to people. */
export const MAX_DEVICE_ID = 256;
export const MAX_DEVICE_LABEL = 200;

/** A device the system lists now. */
export interface AvailableDevice {
  readonly deviceId: string;
  readonly label: string;
}

/**
 * Chromium's own entries for the system's default and communications devices. They are
 * what "System default" means, so they are never offered as a choice.
 */
export function isSystemEntry(device: AvailableDevice): boolean {
  return (
    device.deviceId === 'default' || device.deviceId === 'communications' || device.deviceId === ''
  );
}

export type Resolution =
  /** "System default" was chosen. */
  | { readonly via: 'default' }
  /** The chosen device is connected, as remembered. */
  | { readonly via: 'id'; readonly device: AvailableDevice }
  /** Its id changed (a new port, a reinstall), but the one device with its label is connected. */
  | { readonly via: 'label'; readonly device: AvailableDevice }
  /** Not connected: the system default is used instead. */
  | { readonly via: 'missing'; readonly remembered: RememberedDevice };

/** The device to use for `choice` among `available`. */
export function resolveDevice(
  choice: RememberedDevice | null,
  available: readonly AvailableDevice[],
): Resolution {
  if (choice === null) {
    return { via: 'default' };
  }
  const devices = available.filter((device) => !isSystemEntry(device));
  const byId = devices.find((device) => device.deviceId === choice.id);
  if (byId) {
    return { via: 'id', device: byId };
  }
  // A label is a match only when exactly one device has it: two identical headsets are
  // not told apart by guessing.
  const byLabel =
    choice.label === '' ? [] : devices.filter((device) => device.label === choice.label);
  const [only] = byLabel;
  return byLabel.length === 1 && only
    ? { via: 'label', device: only }
    : { via: 'missing', remembered: choice };
}
