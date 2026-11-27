// The devices the Voice & Video settings offer. Opening them asks for the microphone and
// camera where the system has not decided yet (ADR 0011: when the person first opens
// voice settings, never at start), so it names the devices; the list then follows devices
// being plugged in and out.

import { useEffect, useState } from 'react';

import type { DeviceKind } from '../../shared/devices';
import type { Access, ListedDevice, MediaPort, MediaType } from './media';

export interface DeviceList {
  /** Until the first list arrives. */
  readonly loading: boolean;
  /** Kinds PartyCast may not use; speakers are named only with the microphone. */
  readonly denied: { readonly [K in DeviceKind]: boolean };
  readonly devices: readonly ListedDevice[];
}

const NOTHING_DENIED = { microphone: false, speaker: false, camera: false };

/** The device kinds each request names. */
const KINDS_OF: Readonly<Record<MediaType, readonly DeviceKind[]>> = {
  audio: ['microphone', 'speaker'],
  video: ['camera'],
};

/** Whether `devices` already names devices of `type`: then there is nothing to ask. */
function named(devices: readonly ListedDevice[], type: MediaType): boolean {
  return devices.some((device) => device.kind === KINDS_OF[type][0] && device.label !== '');
}

/** Asks for each type the list does not name yet, and says which were refused. */
async function askUnnamed(media: MediaPort): Promise<DeviceList['denied']> {
  const listed = await media.list();
  const types: MediaType[] = ['audio', 'video'];
  const answers = await Promise.all(
    types.map(
      (type): Promise<Access> =>
        named(listed, type) ? Promise.resolve('granted') : media.ask(type),
    ),
  );
  const denied = types.filter((_, index) => answers[index] === 'denied');
  return {
    microphone: denied.includes('audio'),
    speaker: denied.includes('audio'),
    camera: denied.includes('video'),
  };
}

/**
 * Lists the devices into `show`, the latest list only: lists can overlap when devices
 * change quickly. Returns a function that lists again.
 */
function latestLists(media: MediaPort, show: (devices: readonly ListedDevice[]) => void) {
  let latest = 0;
  return () => {
    const sequence = ++latest;
    const current = (devices: readonly ListedDevice[]) => sequence === latest && show(devices);
    return media.list().then(current, (error: unknown) => {
      console.error('Could not list the media devices', error);
      current([]);
    });
  };
}

export function useDevices(media: MediaPort): DeviceList {
  const [state, setState] = useState<DeviceList>({
    loading: true,
    denied: NOTHING_DENIED,
    devices: [],
  });
  useEffect(() => {
    let live = true;
    let denied = NOTHING_DENIED;
    const refresh = latestLists(media, (devices) => {
      if (live) {
        setState({ loading: false, denied, devices });
      }
    });
    const stop = media.onChange(() => void refresh());
    void askUnnamed(media)
      .then(
        (answer) => {
          denied = answer;
        },
        () => undefined,
      )
      .then(refresh);
    return () => {
      live = false;
      stop();
    };
  }, [media]);
  return state;
}
