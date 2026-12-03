// Opens the device directory and the revocation queue in the profile, and wires the
// device service to them, its sessions and the step-up service.

import { rename } from 'node:fs/promises';
import { join } from 'node:path';

import type { SiblingPublicKeys } from '@partycast/identity';

import { readOptionalFile, writePrivateFile } from '../private-file';
import { fetchNetwork, type ServerNetwork } from '../servers/network';
import type { ServerRegistry } from '../servers/registry';
import type { MemberSigner } from '../servers/sign-in';
import { deliverQueued } from './delivery';
import { DeviceDirectory, type DirectoryStorage } from './directory';
import { type QueueClock, RevocationQueue } from './queue';
import { DeviceService } from './service';
import { DeviceSessions } from './sessions';
import { type ConfirmStepUp, StepUpService, type StepUpSigner } from './step-up';

/** What the device service needs of the identity: public sibling keys and signatures. */
export interface DeviceKeys {
  readonly siblings: SiblingPublicKeys;
  readonly signAuth: MemberSigner;
  readonly proveStepUp: StepUpSigner;
}

export interface OpenDevicesOptions {
  /** The profile directory; the files are `devices.json` and `revocations.json` in it. */
  readonly profile: string;
  readonly identity: DeviceKeys;
  readonly registry: ServerRegistry;
  readonly confirm: ConfirmStepUp;
  readonly forget: (origin: string) => Promise<unknown>;
  readonly changed: () => void;
  readonly network?: ServerNetwork;
  readonly clock?: QueueClock;
}

const systemClock: QueueClock = { now: () => Date.now(), setTimeout, clearTimeout };

/** The device service, with its queue started. */
export async function openDevices(options: OpenDevicesOptions) {
  const { identity, registry, changed } = options;
  const network = options.network ?? fetchNetwork();
  const clock = options.clock ?? systemClock;
  const now = () => Math.floor(clock.now() / 1000);
  const sign = identity.signAuth;
  const sessions = new DeviceSessions({ network, sign, registry, now, onRevoked: changed });
  const stepUp = new StepUpService({
    network,
    confirm: options.confirm,
    sign: identity.proveStepUp,
  });
  const storage = (name: string) => privateStorage(join(options.profile, name));
  const directory = await DeviceDirectory.open({
    storage: storage('devices.json'),
    self: identity.siblings,
    now,
  });
  const ports = { network, sessions };
  const queue = await RevocationQueue.open({
    storage: storage('revocations.json'),
    clock,
    deliver: (revocation) => deliverQueued(ports, revocation, stepUp.confirmed()),
    onChange: changed,
  });
  const service = new DeviceService({ ...options, network, directory, sessions, stepUp, queue });
  queue.start();
  return { service, queue, network, directory, sessions, stepUp };
}

/** A private file in the profile, which an unreadable copy is moved aside from. */
export function privateStorage(file: string): DirectoryStorage {
  return {
    read: () => readOptionalFile(file),
    write: (text) => writePrivateFile(file, text),
    setAside: async () => {
      const aside = `${file}.corrupt-${Date.now()}`;
      await rename(file, aside);
      console.warn(`Moved ${file} aside to ${aside}`);
    },
  };
}
