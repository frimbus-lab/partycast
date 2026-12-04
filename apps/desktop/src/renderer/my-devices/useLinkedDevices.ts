// The person's devices and the notices linked devices leave (ADR 0031, 0032), loaded when
// User Settings → Devices opens and again whenever the main process says they may have
// changed: a `devicesUpdated`, the revocation queue, a sibling message.

import { useCallback, useEffect, useState } from 'react';

import type { DeviceList } from '../../shared/linked-devices';
import type { SiblingNotice } from '../../shared/sibling-sync';
import { useServices } from '../app/services';

export type LoadedDevices =
  | { readonly state: 'loading' }
  | { readonly state: 'loaded'; readonly value: DeviceList }
  | { readonly state: 'failed' };

export function useLinkedDevices() {
  const { bridge } = useServices();
  const [devices, setDevices] = useState<LoadedDevices>({ state: 'loading' });
  const [notices, setNotices] = useState<readonly SiblingNotice[]>([]);
  const refresh = useCallback(() => {
    bridge.devices.list().then(
      (value) => setDevices({ state: 'loaded', value }),
      (error: unknown) => {
        console.error('Could not list the devices', error);
        setDevices({ state: 'failed' });
      },
    );
    bridge.devices.notices().then(setNotices, (error: unknown) => {
      console.error('Could not read the device notices', error);
    });
  }, [bridge]);
  useEffect(() => {
    refresh();
    return bridge.devices.onChange(refresh);
  }, [bridge, refresh]);
  const retry = () => {
    setDevices({ state: 'loading' });
    refresh();
  };
  return { devices, notices, refresh, retry };
}
