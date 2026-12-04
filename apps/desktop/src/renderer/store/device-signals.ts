// What the server connections hear about this person's devices, passed to the main
// process (ADR 0031): a `devicesUpdated` event refreshes the device list, and a
// connection stopped because this device was revoked (`4009`, or `device_revoked` when
// signing in) has the main process check with the server and mark it signed out there.
// An `inbox` event, and every `ready`, after which the inbox must be listed (realtime §1),
// tell the main process to read this device's inbox there (ADR 0032), and a
// `recoveryUpdated` event to read the recovery phrase's state there again (ADR 0033): only
// the origin is passed, never what the event carries.

import type { LinkedDevicesApi } from '../../shared/linked-devices';
import type { RecoveryPhraseApi } from '../../shared/recovery-phrase';
import type { ServerConnections } from './server-connections';

type DevicePort = Pick<LinkedDevicesApi, 'updated' | 'revoked' | 'inbox'>;

/** Follows `connections` until the returned function is called. */
export function followDeviceSignals(
  connections: ServerConnections,
  devices: DevicePort,
  phrase: Pick<RecoveryPhraseApi, 'updated'>,
) {
  const reported = new Set<string>();
  const stopFrames = connections.onFrame((connection, frame) => {
    const { origin } = connection.server;
    if (frame.type === 'devicesUpdated') {
      devices.updated(origin).catch(warn('pass on devicesUpdated'));
    }
    if (frame.type === 'recoveryUpdated') {
      phrase.updated(origin).catch(warn('pass on recoveryUpdated'));
    }
    if (frame.type === 'inbox' || frame.type === 'ready') {
      devices.inbox(origin).catch(warn('pass on the inbox'));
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
