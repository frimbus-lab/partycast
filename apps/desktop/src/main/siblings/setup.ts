// Opens the sibling outbox, the ids seen and the notices in the profile, and wires the
// sender, the receiver and the joiner to the device ports, the servers and the profile.

import { join } from 'node:path';

import type { SiblingPayload } from '@partycast/identity';

import type { DeviceDirectory, DirectoryStorage } from '../devices/directory';
import type { QueueClock } from '../devices/queue';
import type { DeviceService } from '../devices/service';
import type { DeviceSessions } from '../devices/sessions';
import { privateStorage } from '../devices/setup';
import type { StepUpService } from '../devices/step-up';
import type { RecoveryTrust } from '../phrase/trust';
import type { ProfileHandlers } from '../profile/handlers';
import { fetchNetwork, type ServerNetwork } from '../servers/network';
import type { ServerRegistry } from '../servers/registry';
import type { ServerService } from '../servers/service';
import type { SettingsStore } from '../settings/store';
import { type SiblingChecks, sealToSelf } from '../sibling-keys';
import { SiblingApplier } from './apply';
import { SiblingJoiner } from './joiner';
import { SiblingNotices } from './notices';
import { Outbox } from './outbox';
import { ProfileSync } from './profile';
import { SiblingReceiver } from './receiver';
import { SeenIds } from './seen';
import { postSibling, type SealSibling, SiblingSender } from './sender';
import { SiblingSync } from './service';
import { MAX_INBOX, MAX_SEALED_TEXT } from './wire';

/** What sibling messages need of the identity: sealing, opening, and nothing more. */
export interface SiblingKeys {
  readonly seal: SealSibling;
  readonly open: (wire: string, checks: SiblingChecks) => SiblingPayload;
  readonly openFromSelf: (purpose: string, sealed: string) => Uint8Array | undefined;
}

export interface OpenSiblingsOptions {
  /** The profile directory; the files are `sibling-*.json` in it. */
  readonly profile: string;
  readonly keys: SiblingKeys;
  readonly devices: {
    readonly network: ServerNetwork;
    readonly directory: DeviceDirectory;
    readonly sessions: DeviceSessions;
    readonly stepUp: StepUpService;
    readonly service: Pick<DeviceService, 'revoked'>;
  };
  readonly registry: ServerRegistry;
  readonly servers: Pick<ServerService, 'enroll'>;
  readonly settings: Pick<SettingsStore, 'get'>;
  readonly profileHandlers: Pick<
    ProfileHandlers,
    'setNickname' | 'setPicture' | 'removePicture' | 'picture'
  >;
  readonly changed: () => void;
  /** Whose recovery keys to trust (identity §16.2). */
  readonly recovery: Pick<RecoveryTrust, 'received'>;
  readonly clock?: QueueClock;
  /** The network the inbox is read on; it must take a body as large as a full inbox. */
  readonly inboxNetwork?: ServerNetwork;
  /** Where each file is kept; private files in the profile by default. */
  readonly storage?: (name: string) => DirectoryStorage;
}

const systemClock: QueueClock = { now: () => Date.now(), setTimeout, clearTimeout };
const CODE_PURPOSE = 'sibling-invitation';

/** A network that reads a full inbox: 200 messages of 64 KiB, and some room. */
export function inboxNetwork(): ServerNetwork {
  return fetchNetwork({ timeoutMs: 30_000, maxBodyBytes: MAX_INBOX * (MAX_SEALED_TEXT + 256) });
}

/** The sibling service, with its outbox started. */
export async function openSiblings(options: OpenSiblingsOptions) {
  const { devices, registry } = options;
  const { network, directory, sessions } = devices;
  const sending = await openSending(options);
  const { sender, outbox, notices } = sending;
  const receiving = await openReceiving(options, sending);
  const share = { network, registry, directory, sessions, stepUp: devices.stepUp, sender };
  const sync = new SiblingSync({
    ...receiving,
    directory,
    registry,
    sender,
    outbox,
    notices,
    share,
    now: sending.now,
  });
  outbox.start();
  const { joiner, receiver } = receiving;
  return { sync, outbox, notices, sender, joiner, receiver };
}

/** The outbox, the sender and the notices, each on its file. */
async function openSending(options: OpenSiblingsOptions) {
  const { devices, registry, changed, keys } = options;
  const { network, directory, sessions } = devices;
  const clock = options.clock ?? systemClock;
  const now = () => Math.floor(clock.now() / 1000);
  const storage =
    options.storage ?? ((name: string) => privateStorage(join(options.profile, name)));
  const outbox = await Outbox.open({
    storage: storage('sibling-outbox.json'),
    clock,
    post: (posting) => postSibling({ network, sessions, registry, directory }, posting),
    onChange: changed,
  });
  const sender = new SiblingSender({ directory, registry, seal: keys.seal, outbox, now });
  const notices = await SiblingNotices.open(storage('sibling-notices.json'), changed);
  const seen = await SeenIds.open(storage('sibling-seen.json'));
  return { clock, now, outbox, sender, notices, seen };
}

/** What acts on received messages, and the receiver that checks them first. */
async function openReceiving(
  options: OpenSiblingsOptions,
  sending: Awaited<ReturnType<typeof openSending>>,
) {
  const { devices, registry, changed, keys } = options;
  const { clock, now, outbox, sender, notices, seen } = sending;
  const { directory, sessions } = devices;
  const joiner = openJoiner(options, sending);
  const profile = new ProfileSync({
    settings: options.settings,
    profile: options.profileHandlers,
    sender,
  });
  const applier = new SiblingApplier({
    ...{ directory, registry, notices, joiner, outbox, profile, now, changed },
    recovery: options.recovery,
    checkRevoked: () => checkRevoked(registry, devices.service),
  });
  const receiver = new SiblingReceiver({
    ...{ sessions, registry, directory, seen, clock },
    network: options.inboxNetwork ?? inboxNetwork(),
    open: keys.open,
    apply: (message, received) => applier.apply(message, received),
    afterRound: () => joiner.retryDue(),
  });
  return { joiner, profile, receiver };
}

function openJoiner(
  options: OpenSiblingsOptions,
  { clock, sender, notices }: Awaited<ReturnType<typeof openSending>>,
): SiblingJoiner {
  const { devices, registry, changed, keys } = options;
  const { network, directory } = devices;
  return new SiblingJoiner({
    ...{ network, registry, directory, notices, sender, clock, changed },
    servers: options.servers,
    sealCode: (code) =>
      sealToSelf(directory.self.boxKey, CODE_PURPOSE, new TextEncoder().encode(code)),
    openCode: (sealed) => decodeText(keys.openFromSelf(CODE_PURPOSE, sealed)),
  });
}

function decodeText(bytes: Uint8Array | undefined): string | undefined {
  return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
}

/** A sibling said this device was revoked: each server is asked, as a 4009 would (#58). */
async function checkRevoked(
  registry: Pick<ServerRegistry, 'list'>,
  devices: Pick<DeviceService, 'revoked'>,
): Promise<void> {
  for (const entry of registry.list().filter((e) => !e.signedOut)) {
    await devices.revoked(entry.origin);
  }
}
