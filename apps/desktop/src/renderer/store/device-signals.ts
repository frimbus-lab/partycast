// What the server connections hear about this person's devices, passed to the main
// process (ADR 0031): a `devicesUpdated` event refreshes the device list, and a
// connection stopped because this device was revoked (`4009`, or `device_revoked` when
// signing in) has the main process check with the server and mark it signed out there.

import type { LinkedDevicesApi } from '../../shared/linked-devices';
import type { ServerConnections } from './server-connections';

type DevicePort = Pick<LinkedDevicesApi, 'updated' | 'revoked'>;

/** Follows `connections` until the returned function is called. */
export function followDeviceSignals(connections: ServerConnections, devices: DevicePort) {
  const reported = new Set<string>();
  const stopFrames = connections.onFrame((connection, frame) => {
    if (frame.type === 'devicesUpdated') {
      devices.updated(connection.server.origin).catch(warn('pass on devicesUpdated'));
    }
  });
  const stopStates = connections.subscribe(() => {
    for (const connection of connections.list()) {
      const { origin } = connection.server;
      const { status } = connection.getState();
      const revoked = status.state === 'failed' && status.failure.reason === 'device_revoked';
      if (revoked && !reported.has(origin)) {
        devices.revoked(origin).catch(warn('report a revoked device'));
      }
      if (revoked) {
        reported.add(origin);
      } else {
        reported.delete(origin);
      }
    }
  });
  return () => {
    stopFrames();
    stopStates();
  };
}

function warn(what: string) {
  return (error: unknown) => console.warn(`Could not ${what}`, error);
}
