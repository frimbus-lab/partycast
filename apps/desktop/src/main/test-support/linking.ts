// Two devices for linking tests: a host that is a member of fake servers, with its real
// sessions, step-up service and directory, and a new guest device with no server. Both
// reach the servers' in-memory relays; the native dialogs are faked at their ports, and
// time only moves when a test advances it.

import { randomBytes } from 'node:crypto';

import { type PairingInvite, parsePairingInvite, siblingPublicKeys } from '@partycast/identity';
import { vi } from 'vitest';

import type { LinkingState } from '../../shared/device-linking';
import { DeviceDirectory } from '../devices/directory';
import type { ConfirmComparison } from '../linking/comparison';
import type { GuestPorts, GuestTarget } from '../linking/guest';
import { type HostPorts, type HostSlot, openHostSlot } from '../linking/host';
import { LinkProgress } from '../linking/progress';
import type { Timers } from '../linking/relay';
import type { ConnectRelay } from '../linking/relay-socket';
import type { SharedProfile } from '../linking/share';
import { signMemberContext } from '../member-keys';
import type { ServerNetwork } from '../servers/network';
import { RateLimit } from '../servers/rate-limit';
import { ServerRegistry } from '../servers/registry';
import { ServerService } from '../servers/service';
import { deviceServiceFor, networkOf } from './device-service';
import { MemoryFile } from './devices';
import type { FakeServer } from './fake-server';
import { MemoryStorage } from './servers';

/** Timers that fire only when `advance` passes them. */
export class ManualTimers implements Timers {
  private now = 0;
  private next = 1;
  private readonly tasks = new Map<number, { at: number; run: () => void }>();

  setTimeout(run: () => void, ms: number): unknown {
    const id = this.next++;
    this.tasks.set(id, { at: this.now + ms, run });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  /** Moves time on by `ms`, running each timer that falls due, in order. */
  advance(ms: number): void {
    this.now += ms;
    const due = [...this.tasks].filter(([, task]) => task.at <= this.now);
    for (const [id, task] of due.sort(([, a], [, b]) => a.at - b.at)) {
      this.tasks.delete(id);
      task.run();
    }
  }

  get pending(): number {
    return this.tasks.size;
  }
}

/** Routes each relay URL to the relay of the fake server at its host. */
export function relaysOf(servers: readonly FakeServer[]): ConnectRelay {
  return (url, events) => {
    const host = new URL(url).host;
    const server = servers.find((s) => new URL(s.origin).host === host);
    if (!server) {
      throw new Error(`No relay at ${url}`);
    }
    return server.linking.relay.connect(url, events);
  };
}

/** The comparison dialog: records the digits it showed and answers `answer`. */
export function comparisonDialog(answer: boolean | (() => Promise<boolean>) = true) {
  return vi.fn<ConfirmComparison>(() =>
    typeof answer === 'boolean' ? Promise.resolve(answer) : answer(),
  );
}

export const SHARED: SharedProfile = {
  profile: { nickname: 'Ana', custom: {} },
  settings: { locale: 'pt-BR' },
};

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** The host device, a member of each of `servers`. */
export async function hostDevice(servers: readonly FakeServer[]) {
  const base = await deviceServiceFor(servers);
  base.queue.stop();
  const timers = new ManualTimers();
  const compare = comparisonDialog();
  const share = vi.fn(() => Promise.resolve(SHARED));
  const announce = vi.fn<NonNullable<HostPorts['announce']>>(() => Promise.resolve());
  const ports: HostPorts = {
    ...base,
    connect: relaysOf(servers),
    timers,
    now: nowSeconds,
    compare,
    share,
    announce,
  };
  return { ...base, ports, timers, compare, share, announce };
}

/** The server service of a device with `seed`, whose confirmations all answer yes. */
async function serversOf(seed: Uint8Array, network: ServerNetwork) {
  const registry = await ServerRegistry.load(new MemoryStorage());
  const allowlist = { addServer: vi.fn(), removeServer: vi.fn(), setMedia: vi.fn() };
  const ask = () => Promise.resolve(true);
  const service = new ServerService({
    registry,
    network,
    sign: (context) => signMemberContext(seed, context),
    allowlist,
    confirm: { join: ask, forget: ask, leave: ask, reach: ask },
    openedByUser: () => false,
    inspectLimit: new RateLimit(10, 60_000),
    now: nowSeconds,
  });
  return { registry, service };
}

/** A new device with no server. */
export async function guestDevice(servers: readonly FakeServer[]) {
  const seed = new Uint8Array(randomBytes(32));
  const self = siblingPublicKeys(seed);
  const network = networkOf(servers);
  const { registry, service } = await serversOf(seed, network);
  const directory = await DeviceDirectory.open({ storage: new MemoryFile(), self, now: () => 9 });
  const timers = new ManualTimers();
  const compare = comparisonDialog();
  const confirmJoin = vi.fn(() => Promise.resolve(true));
  const apply = vi.fn<GuestPorts['apply']>(() => Promise.resolve());
  const changed = vi.fn();
  const ports: GuestPorts = {
    network,
    connect: relaysOf(servers),
    timers,
    now: nowSeconds,
    compare,
    confirmJoin,
    directory,
    servers: service,
    apply,
    changed,
  };
  const parts = { seed, self, registry, service, directory, ports, timers };
  return { ...parts, compare, confirmJoin, apply, changed };
}

/** A progress that records each state. */
export function recordedProgress(role: LinkingState['role']) {
  const states: LinkingState[] = [];
  const progress = new LinkProgress(role, { origin: 'https://relay', name: 'Relay' }, (s) =>
    states.push(s),
  );
  return { progress, states };
}

/** Opens a slot on the host and the guest's target for it, from its app link. */
export async function openPairing(host: { ports: HostPorts }) {
  const slot = (await openHostSlot(host.ports)) as HostSlot;
  const invite = parsePairingInvite(slot.invite.link) as PairingInvite;
  const target: GuestTarget = { invite, name: slot.entry.name };
  return { slot, target };
}
