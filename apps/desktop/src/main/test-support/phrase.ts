// A device of one person on fake servers with the recovery phrase wired as `phrase/setup.ts`
// wires it: its own seed, registry, sessions, step-up dialog, directory, trust, retry
// queue and flows, storage in memory and the clock vitest fakes. The secure window is a
// script: each view gets the reply a test chose, and the views shown are recorded.

import { randomBytes, randomInt } from 'node:crypto';

import { type AuthContext, siblingPublicKeys } from '@partycast/identity';
import { vi } from 'vitest';

import type { PhraseReply, PhraseView } from '../../shared/phrase-window';
import { DeviceDirectory } from '../devices/directory';
import { DeviceSessions } from '../devices/sessions';
import { type StepUpQuestion, StepUpService } from '../devices/step-up';
import { memberPublicKey, proveStepUp, signMemberContext } from '../member-keys';
import { pinAddress } from '../phrase/address';
import { phraseFlows } from '../phrase/flows';
import { PhraseQueue } from '../phrase/queue';
import { PhraseSecret } from '../phrase/secret';
import { PhraseServers } from '../phrase/servers';
import { type LateTrust, openTrust } from '../phrase/setup';
import type { PhraseScreens } from '../phrase/steps';
import { NetworkAllowlist } from '../servers/allowlist';
import { RateLimit } from '../servers/rate-limit';
import { ServerRegistry } from '../servers/registry';
import { ServerService } from '../servers/service';
import { networkOf } from './device-service';
import { MemoryFile } from './devices';
import type { FakeServer } from './fake-server';
import { MemoryStorage } from './servers';
import { ScriptedConfirmations } from './service';

export const clock = {
  now: () => Date.now(),
  setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
const now = () => Math.floor(Date.now() / 1000);

type Respond = (view: PhraseView, screens: FakeScreens) => PhraseReply;

/** The secure window as a script. */
export class FakeScreens implements PhraseScreens {
  readonly views: PhraseView[] = [];
  closed = 0;
  focused = 0;

  constructor(public respond: Respond = () => ({ action: 'cancel' })) {}

  show(view: PhraseView): Promise<PhraseReply> {
    this.views.push(view);
    return Promise.resolve(this.respond(view, this));
  }

  display(view: PhraseView): void {
    this.views.push(view);
  }

  close(): void {
    this.closed += 1;
  }

  focus(): void {
    this.focused += 1;
  }

  /** The words the window showed last. */
  get words(): readonly string[] {
    const shown = this.views.filter((v) => v.screen === 'words');
    const last = shown.at(-1);
    return last?.screen === 'words' ? last.words : [];
  }

  /** The screens shown, in order. */
  get screens(): PhraseView['screen'][] {
    return this.views.map((view) => view.screen);
  }
}

/**
 * Goes through making a phrase as a careful person would: continues, writes the words
 * down and types back the ones asked for. `overrides` answers some screens otherwise.
 */
export function writer(overrides: Partial<Record<PhraseView['screen'], Respond>> = {}): Respond {
  return (view, screens) => {
    const override = overrides[view.screen];
    if (override) {
      return override(view, screens);
    }
    if (view.screen === 'confirm') {
      return { action: 'words', words: view.positions.map((p) => screens.words[p] ?? '') };
    }
    return { action: 'continue' };
  };
}

/** A registry where this device's key is member `member` of each server of `on`. */
async function joined(seed: Uint8Array, on: readonly FakeServer[], member: number) {
  const registry = await ServerRegistry.load(new MemoryStorage());
  for (const [index, server] of on.entries()) {
    const keyId = server.devices.enroll(memberPublicKey(seed, server.fingerprint), member);
    const { origin, fingerprint, key, name } = server;
    await registry.save({ origin, fingerprint, key, name, addedAt: index, keyId });
  }
  return registry;
}

export interface PhraseDeviceOptions {
  readonly seed?: Uint8Array;
  /** The member this device's keys belong to, on every server of `on`. */
  readonly member?: number;
}

/** A device of the person, member `member` of each server of `on`. */
export async function phraseDevice(
  world: readonly FakeServer[],
  on: readonly FakeServer[],
  options: PhraseDeviceOptions = {},
) {
  const seed = options.seed ?? new Uint8Array(randomBytes(32));
  const registry = await joined(seed, on, options.member ?? 1);
  const network = networkOf(world);
  const sign = (context: AuthContext) => signMemberContext(seed, context);
  const sessions = new DeviceSessions({ network, sign, registry, now, onRevoked: vi.fn() });
  const { files, storage } = memoryFiles();
  const self = siblingPublicKeys(seed);
  const directory = await DeviceDirectory.open({ storage: storage('devices.json'), self, now });
  const late: LateTrust = {};
  const trust = await openTrust({ profile: '', directory, late, clock, storage });
  const parts = {
    seed,
    registry,
    network,
    sign,
    sessions,
    directory,
    trust,
    ...scriptedStepUp(seed, network),
  };
  const phrase = await phraseParts(parts, storage);
  late.servers = phrase.servers;
  phrase.queue.start();
  return { ...parts, files, storage, late, ...phrase };
}

/** Files in memory, by name, created when first asked for. */
function memoryFiles() {
  const files = new Map<string, MemoryFile>();
  const storage = (name: string) =>
    files.get(name) ?? files.set(name, new MemoryFile()).get(name) ?? new MemoryFile();
  return { files, storage };
}

/** A step-up dialog that records each question and answers `confirm.answer`. */
function scriptedStepUp(seed: Uint8Array, network: ReturnType<typeof networkOf>) {
  const asked: StepUpQuestion[] = [];
  const confirm = { answer: true };
  const stepUp = new StepUpService({
    network,
    confirm: (question) => {
      asked.push(question);
      return Promise.resolve(confirm.answer);
    },
    sign: (context, step) => proveStepUp(seed, context, step),
  });
  return { stepUp, asked, confirm };
}

interface Parts {
  readonly registry: ServerRegistry;
  readonly network: ReturnType<typeof networkOf>;
  readonly sign: ConstructorParameters<typeof ServerService>[0]['sign'];
  readonly sessions: DeviceSessions;
  readonly stepUp: StepUpService;
  readonly trust: Awaited<ReturnType<typeof openTrust>>;
}

/** The queue and the phrase across servers, each delivering through the other. */
async function phraseServers(parts: Parts, storage: (name: string) => MemoryFile) {
  const { registry, network, sessions, stepUp, trust } = parts;
  let delivering: PhraseServers | undefined;
  const queue = await PhraseQueue.open({
    storage: storage('recovery-queue.json'),
    clock,
    deliver: (task) => delivering?.deliver(task) ?? Promise.resolve('retry' as const),
    onChange: vi.fn(),
  });
  const servers = new PhraseServers({
    ...{ network, sessions, registry, queue, now },
    trusted: () => trust.trusted,
    confirmed: () => stepUp.confirmed(),
  });
  delivering = servers;
  return { queue, servers };
}

async function phraseParts(parts: Parts, storage: (name: string) => MemoryFile) {
  const { registry, network, sign, stepUp, trust } = parts;
  const { queue, servers } = await phraseServers(parts, storage);
  const confirm = new ScriptedConfirmations();
  const serverService = new ServerService({
    ...{ registry, network, sign, now },
    allowlist: new NetworkAllowlist([]),
    confirm,
    openedByUser: () => true,
    inspectLimit: new RateLimit(10, 60_000),
  });
  const ports = {
    screens: new FakeScreens(),
    announce: vi.fn((_keys: unknown, _proof?: string) => Promise.resolve()),
    progress: vi.fn(),
    serversChanged: vi.fn(),
  };
  const flows = phraseFlows({
    ...{ ...ports, trust, servers, serverService, sign },
    devices: { network, stepUp },
    pinAddress: pinAddress({ reach: (text) => serverService.pinByAddress(text) }),
    randomInt: (bound) => randomInt(bound),
    newSecret: () => PhraseSecret.generate(),
  });
  /** `addresses`: each native question asked before trusting a server by its address. */
  /** `confirmations.answer`: the person's answer to each of them. */
  const addresses = confirm.asked;
  return { queue, servers, serverService, ...ports, flows, addresses, confirmations: confirm };
}

export type PhraseDevice = Awaited<ReturnType<typeof phraseDevice>>;
