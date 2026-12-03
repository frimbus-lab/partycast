// The device API as the renderer calls it over IPC. The renderer is untrusted, so every
// argument is checked here; a malformed one is an `invalid` outcome, never a call.

import { isOrigin } from '@partycast/identity';

import { type DeviceAction, type DeviceList, MAX_LABEL_LENGTH } from '../../shared/linked-devices';
import type { DeviceService } from './service';

export interface DeviceHandlers {
  list(): Promise<DeviceList>;
  rename(ref: unknown, label: unknown): Promise<DeviceAction>;
  revoke(ref: unknown): Promise<DeviceAction>;
  signOut(): Promise<DeviceAction>;
  updated(origin: unknown): void;
  revoked(origin: unknown): Promise<boolean>;
}

/** Refs are UUIDs; anything longer is refused unread. */
const MAX_REF_LENGTH = 64;

const INVALID: Promise<DeviceAction> = Promise.resolve({ outcome: 'invalid' });

export function deviceHandlers(service: Pick<DeviceService, keyof DeviceHandlers>): DeviceHandlers {
  return {
    list: () => logged(service.list(), 'list the devices'),
    rename: (ref, label) =>
      isText(ref, MAX_REF_LENGTH) && isText(label, MAX_LABEL_LENGTH)
        ? logged(service.rename(ref, label), 'rename a device')
        : INVALID,
    revoke: (ref) =>
      isText(ref, MAX_REF_LENGTH) ? logged(service.revoke(ref), 'revoke a device') : INVALID,
    signOut: () => logged(service.signOut(), 'sign this device out'),
    updated: (origin) => {
      if (isOriginText(origin)) {
        service.updated(origin);
      }
    },
    revoked: (origin) =>
      isOriginText(origin)
        ? logged(service.revoked(origin), 'check a revocation')
        : Promise.resolve(false),
  };
}

function isText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength;
}

function isOriginText(value: unknown): value is string {
  return typeof value === 'string' && isOrigin(value);
}

/** Logs a failure the service did not foresee, then lets the renderer see the rejection. */
function logged<T>(work: Promise<T>, what: string): Promise<T> {
  return work.catch((error: unknown) => {
    console.error(`Could not ${what}`, error);
    throw error;
  });
}
