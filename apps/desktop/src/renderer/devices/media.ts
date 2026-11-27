// The renderer's view of the system's media devices, behind a port so views can be
// tested without hardware: asking for the microphone or camera, listing devices, and
// hearing when one is plugged in or out.

import type { AvailableDevice, DeviceKind } from '../../shared/devices';
import { MEDIA_KINDS } from '../../shared/devices';

export interface ListedDevice extends AvailableDevice {
  readonly kind: DeviceKind;
}

/** Whether the person let PartyCast use a kind of device. */
export type Access = 'granted' | 'denied' | 'none';

export type MediaType = 'audio' | 'video';

export interface MediaPort {
  /**
   * Asks for the microphone (`audio`) or camera (`video`), then lets it go at once. Not
   * asked again once the system says it was granted or refused, so the device's light
   * does not come on each time the settings open.
   */
  ask(type: MediaType): Promise<Access>;
  list(): Promise<readonly ListedDevice[]>;
  onChange(listener: () => void): () => void;
}

const KIND_OF = Object.fromEntries(
  Object.entries(MEDIA_KINDS).map(([kind, media]) => [media, kind]),
) as Record<string, DeviceKind | undefined>;

const PERMISSION_NAMES: Readonly<Record<MediaType, string>> = {
  audio: 'microphone',
  video: 'camera',
};

/** What the system already decided for `type`, where it can say. */
async function decided(
  permissions: Permissions | undefined,
  type: MediaType,
): Promise<Access | undefined> {
  try {
    const name = PERMISSION_NAMES[type] as PermissionName;
    const { state } = (await permissions?.query({ name })) ?? { state: 'prompt' };
    return state === 'granted' ? 'granted' : state === 'denied' ? 'denied' : undefined;
  } catch {
    return undefined;
  }
}

/** Opens `type` and lets it go at once: what makes the system ask, and name devices. */
async function open(devices: MediaDevices, type: MediaType): Promise<Access> {
  try {
    const stream = await devices.getUserMedia({ [type]: true });
    for (const track of stream.getTracks()) {
      track.stop();
    }
    return 'granted';
  } catch (error) {
    return (error as DOMException).name === 'NotAllowedError' ? 'denied' : 'none';
  }
}

/**
 * The port over `navigator.mediaDevices`, and `navigator.permissions` for what was
 * decided already; without media support, nothing is listed.
 */
export function browserMedia(
  devices: MediaDevices | undefined,
  permissions?: Permissions,
): MediaPort {
  return {
    ask: async (type) =>
      devices ? ((await decided(permissions, type)) ?? (await open(devices, type))) : 'none',
    list: async () =>
      (devices ? await devices.enumerateDevices() : []).flatMap((device) => {
        const kind = KIND_OF[device.kind];
        return kind ? [{ kind, deviceId: device.deviceId, label: device.label }] : [];
      }),
    onChange: (listener) => {
      devices?.addEventListener('devicechange', listener);
      return () => devices?.removeEventListener('devicechange', listener);
    },
  };
}
