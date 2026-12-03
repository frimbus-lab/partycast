// Opens the recovery phrase's files in the profile and wires its flows to the secure
// window, the servers, the step-up service and the siblings. The trust in recovery keys
// opens first, before sibling messages are read, so no `recovery` message bypasses it.

import { randomInt } from 'node:crypto';
import { join } from 'node:path';

import { verifyRecoveryChange } from '@partycast/identity';

import type { PhraseProgress } from '../../shared/recovery-phrase';
import type { DeviceDirectory, DirectoryStorage } from '../devices/directory';
import type { RecoveryKeys } from '../devices/directory-file';
import type { QueueClock } from '../devices/queue';
import type { DeviceSessions } from '../devices/sessions';
import { privateStorage } from '../devices/setup';
import type { StepUpService } from '../devices/step-up';
import type { ServerNetwork } from '../servers/network';
import type { ServerService } from '../servers/service';
import type { MemberSigner } from '../servers/sign-in';
import { type AddressQuestion, pinAddress } from './address';
import { phraseFlows } from './flows';
import { phraseHandlers } from './handlers';
import { PhraseNudges } from './nudges';
import { stateOn } from './on-server';
import { PhraseQueue } from './queue';
import { PhraseSecret } from './secret';
import { PhraseServers } from './servers';
import { RecoveryPhraseService } from './service';
import { ServerStates } from './states';
import type { PhraseScreens } from './steps';
import type { PhraseQuestion } from './text';
import { RecoveryTrust } from './trust';

const systemClock: QueueClock = { now: () => Date.now(), setTimeout, clearTimeout };

/** The keys' consumers that exist only once everything else is open. */
export interface LateTrust {
  servers?: PhraseServers;
  changed?: () => void;
}

export async function openTrust(options: {
  readonly profile: string;
  readonly directory: DeviceDirectory;
  readonly late: LateTrust;
  readonly clock?: QueueClock;
  readonly storage?: (name: string) => DirectoryStorage;
}): Promise<RecoveryTrust> {
  const { late } = options;
  const storage =
    options.storage ?? ((name: string) => privateStorage(join(options.profile, name)));
  return RecoveryTrust.open({
    storage: storage('recovery-trust.json'),
    directory: options.directory,
    clock: options.clock ?? systemClock,
    verify: verifyRecoveryChange,
    trusted: async () => {
      await late.servers?.trustChanged();
      late.changed?.();
    },
    changed: () => late.changed?.(),
  });
}

export interface OpenPhraseOptions {
  readonly profile: string;
  readonly trust: RecoveryTrust;
  readonly late: LateTrust;
  readonly sign: MemberSigner;
  readonly devices: {
    readonly network: ServerNetwork;
    readonly sessions: DeviceSessions;
    readonly directory: DeviceDirectory;
    readonly stepUp: StepUpService;
  };
  readonly servers: Pick<ServerService, 'registry' | 'recover'>;
  readonly announce: (keys: RecoveryKeys | null, proof?: string) => Promise<void>;
  readonly screens: PhraseScreens;
  readonly confirm: (question: PhraseQuestion) => Promise<boolean>;
  readonly confirmAddress: (question: AddressQuestion) => Promise<boolean>;
  readonly changed: () => void;
  /** The server list changed: the main window reloads it. */
  readonly serversChanged: () => void;
  readonly progress: (progress: PhraseProgress) => void;
  readonly clock?: QueueClock;
  readonly storage?: (name: string) => DirectoryStorage;
}

interface Opened {
  readonly queue: PhraseQueue;
  readonly servers: PhraseServers;
  readonly clock: QueueClock;
  readonly now: () => number;
  readonly storage: (name: string) => DirectoryStorage;
}

/** The recovery phrase's service and handlers, with its queue started. */
export async function openPhrase(options: OpenPhraseOptions) {
  const opened = await openServers(options);
  const { queue, servers } = opened;
  options.late.servers = servers;
  options.late.changed = options.changed;
  const service = await phraseService(options, opened);
  const stopObserving = options.servers.registry.observe(() => {
    servers
      .serversChanged()
      .catch((error: unknown) => console.warn('Could not follow the servers', error));
  });
  queue.start();
  const stop = () => {
    stopObserving();
    queue.stop();
    options.trust.stop();
    options.screens.close();
  };
  return { handlers: phraseHandlers(service), service, queue, stop };
}

/** The retry queue and the phrase across servers, each delivering through the other. */
async function openServers(options: OpenPhraseOptions): Promise<Opened> {
  const clock = options.clock ?? systemClock;
  const now = () => Math.floor(clock.now() / 1000);
  const storage =
    options.storage ?? ((name: string) => privateStorage(join(options.profile, name)));
  const { devices, trust } = options;
  let delivering: PhraseServers | undefined;
  const queue = await PhraseQueue.open({
    storage: storage('recovery-queue.json'),
    clock,
    deliver: (task) => delivering?.deliver(task) ?? Promise.resolve('retry' as const),
    onChange: options.changed,
  });
  const servers = new PhraseServers({
    ...{ ...devices, registry: options.servers.registry, queue, now },
    trusted: () => trust.trusted,
    confirmed: () => devices.stepUp.confirmed(),
  });
  delivering = servers;
  return { queue, servers, clock, now, storage };
}

async function phraseService(options: OpenPhraseOptions, opened: Opened) {
  const { devices, trust } = options;
  const { queue, servers, clock, now } = opened;
  const states = new ServerStates({
    read: (entry) => stateOn(devices, entry),
    clock,
    queued: (origin) =>
      queue.list().some((task) => task.kind === 'commit' && task.origin === origin),
  });
  const nudges = await PhraseNudges.open(opened.storage('recovery-nudges.json'), now());
  return new RecoveryPhraseService({
    ...{ trust, servers, states, nudges, now, flows: flowsOf(options, servers) },
    ...{ screens: options.screens, directory: devices.directory, stepUp: devices.stepUp },
    ...{ confirm: options.confirm, announce: options.announce },
    ...{ changed: options.changed, progress: options.progress },
  });
}

function flowsOf(options: OpenPhraseOptions, servers: PhraseServers) {
  const address = pinAddress({
    network: options.devices.network,
    registry: options.servers.registry,
    confirm: options.confirmAddress,
  });
  return phraseFlows({
    ...options,
    servers,
    serverService: options.servers,
    pinAddress: address,
    randomInt: (bound) => randomInt(bound),
    newSecret: () => PhraseSecret.generate(),
  });
}
