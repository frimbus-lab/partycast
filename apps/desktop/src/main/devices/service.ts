// What the renderer may ask of the main process about the person's devices (ADR 0031):
// list them across servers, rename one, revoke one, sign this device out. The renderer
// names devices by opaque refs and gets typed outcomes; every change is confirmed in a
// native dialog before anything is signed (`step-up.ts`).

import type { Device } from '@partycast/protocol';
import type {
  DeviceAction,
  DeviceList,
  DeviceRef,
  ServerOutcome,
} from '../../shared/linked-devices';

import { checkNickname } from '../../shared/nickname';
import type { ServerNetwork } from '../servers/network';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import { success } from '../servers/result';
import { type KeyOnServer, renameOn, revokeOn, revokeOutcome } from './delivery';
import type { DeviceDirectory } from './directory';
import { type DeviceTarget, mergeDevices, RefTable, type ServerListing, selfKeyId } from './merge';
import type { RevocationQueue } from './queue';
import type { DeviceSessions } from './sessions';
import type { StepUpGrant, StepUpService } from './step-up';
import { listDevices } from './wire';

export interface DeviceServiceOptions {
  readonly network: ServerNetwork;
  readonly registry: ServerRegistry;
  readonly directory: DeviceDirectory;
  readonly sessions: DeviceSessions;
  readonly stepUp: StepUpService;
  readonly queue: Pick<RevocationQueue, 'add' | 'list'>;
  /** Forgets a server this device was signed out of, without asking: the person did. */
  readonly forget: (origin: string) => Promise<unknown>;
  /** Tells the main window the list may have changed. */
  readonly changed: () => void;
}

/** What siblings hear of a change made here (ADR 0032); see `siblings/service.ts`. */
export interface DeviceHooks {
  renamed(deviceId: string, label: string | null): Promise<void>;
  revoked(deviceId: string): Promise<void>;
}

/** One server an action reaches, with the key it acts on and its name for the dialog. */
interface Reach extends KeyOnServer {
  readonly entry: ServerEntry;
}

/** A device's name in the dialog, and the servers an action on it reaches. */
interface Plan {
  readonly label: string | null;
  readonly reaches: readonly Reach[];
}

export class DeviceService {
  private readonly refs = new RefTable();
  private hooks: DeviceHooks | undefined;

  constructor(private readonly options: DeviceServiceOptions) {}

  /** Tells `hooks` of each device renamed or revoked from now on. */
  observe(hooks: DeviceHooks): void {
    this.hooks = hooks;
  }

  async list(): Promise<DeviceList> {
    const servers = await this.listings();
    const { directory, queue } = this.options;
    const { self, siblings } = directory;
    const pending = queue.list();
    return { devices: mergeDevices({ self, siblings, servers, pending, refs: this.refs }) };
  }

  async rename(ref: DeviceRef, label: string): Promise<DeviceAction> {
    const target = this.refs.resolve(ref);
    const checked = checkNickname(label);
    const plan = target && checked.ok ? this.plan(target, await this.listings()) : undefined;
    if (!(target && checked.ok && plan)) {
      return { outcome: 'invalid' };
    }
    const grant = await this.options.stepUp.authorize({
      action: 'renameDevice',
      device: plan.label,
      current: target.kind === 'self',
      servers: plan.reaches.map((reach) => reach.entry.name),
      label: checked.nickname,
    });
    return grant
      ? this.renameEverywhere({ target, plan, label: checked.nickname, grant })
      : DECLINED;
  }

  async revoke(ref: DeviceRef): Promise<DeviceAction> {
    const target = this.refs.resolve(ref);
    if (target?.kind === 'self') {
      return this.signOut();
    }
    const plan = target && this.plan(target, await this.listings());
    if (!(target && plan)) {
      return { outcome: 'invalid' };
    }
    const grant = await this.authorizeRevoke(plan, false);
    if (!grant) {
      return DECLINED;
    }
    const deviceId = target.kind === 'sibling' ? target.deviceId : null;
    const how = { grant, deviceId, label: plan.label, self: false };
    const servers = await Promise.all(plan.reaches.map((reach) => this.revokeOne(reach, how)));
    if (deviceId !== null && servers.some(isUnderway)) {
      await this.tell((hooks) => hooks.revoked(deviceId));
    }
    this.options.changed();
    return { outcome: 'done', servers };
  }

  async signOut(): Promise<DeviceAction> {
    const plan = this.plan({ kind: 'self' }, await this.listings());
    if (!plan) {
      return { outcome: 'invalid' };
    }
    const grant = await this.authorizeRevoke(plan, true);
    if (!grant) {
      return DECLINED;
    }
    const { deviceId, label } = this.options.directory.self;
    const how = { grant, deviceId, label, self: true };
    const servers = await Promise.all(
      plan.reaches.map(async (reach) => {
        const outcome = await this.revokeOne(reach, how);
        if (outcome.outcome === 'done' || outcome.outcome === 'pending') {
          await this.forget(reach.entry.origin);
        }
        return outcome;
      }),
    );
    this.options.changed();
    return { outcome: 'done', servers };
  }

  /** The renderer heard `devicesUpdated` from `origin`. */
  updated(origin: string): void {
    if (this.options.registry.get(origin)) {
      this.options.changed();
    }
  }

  /**
   * The renderer's connection to `origin` closed with 4009: checks with the server, and
   * resolves whether this device is revoked there, which the sessions then record.
   */
  async revoked(origin: string): Promise<boolean> {
    const entry = this.options.registry.get(origin);
    if (!entry || entry.signedOut) {
      return entry !== undefined;
    }
    const signedIn = await this.options.sessions.signIn(entry);
    return !signedIn.ok && signedIn.reason === 'device_revoked';
  }

  /** Learns this device's key id on `origin` with a token the server just issued. */
  async learnKeyId(origin: string, token: string): Promise<void> {
    const devices = await listDevices(this.options.network, { origin, token });
    const current = devices.ok ? devices.value.find((device) => device.current) : undefined;
    if (current && this.options.registry.get(origin)?.keyId !== current.id) {
      await this.options.registry.patch(origin, { keyId: current.id });
    }
  }

  /** Every joined server's devices, learning this device's key id on each. */
  private async listings(): Promise<ServerListing[]> {
    const servers = await Promise.all(this.options.registry.list().map((e) => this.listing(e)));
    for (const server of servers) {
      const keyId = selfKeyId(server);
      if (keyId !== undefined && keyId !== server.entry.keyId) {
        await this.options.registry.patch(server.entry.origin, { keyId });
      }
    }
    return servers;
  }

  private async listing(entry: ServerEntry): Promise<ServerListing> {
    if (entry.signedOut) {
      return { entry, listing: { kind: 'revoked' } };
    }
    const { network, sessions } = this.options;
    const listed = await sessions.run<Device[] | null>(entry, (session) =>
      session.devices
        ? listDevices(network, { ...entry, token: session.token })
        : Promise.resolve(success(null)),
    );
    if (!listed.ok) {
      const kind = listed.reason === 'device_revoked' ? 'revoked' : 'unreachable';
      return { entry, listing: { kind } };
    }
    const devices = listed.value;
    return { entry, listing: devices ? { kind: 'listed', devices } : { kind: 'unsupported' } };
  }

  /** The servers an action on `target` reaches, or `undefined` if none does. */
  private plan(target: DeviceTarget, servers: readonly ServerListing[]): Plan | undefined {
    const reaches = servers.flatMap((server) => {
      const keyId = this.keyIdOf(target, server);
      return keyId === undefined || !reachable(server, keyId)
        ? []
        : [{ entry: server.entry, pin: server.entry, keyId }];
    });
    return reaches.length === 0 ? undefined : { label: this.labelOf(target, servers), reaches };
  }

  private keyIdOf(target: DeviceTarget, server: ServerListing): number | undefined {
    const { origin } = server.entry;
    switch (target.kind) {
      case 'self':
        return selfKeyId(server);
      case 'sibling':
        return this.options.directory.siblings.find((s) => s.deviceId === target.deviceId)?.keyIds[
          origin
        ];
      case 'server':
        return target.origin === origin ? target.keyId : undefined;
    }
  }

  private labelOf(target: DeviceTarget, servers: readonly ServerListing[]): string | null {
    if (target.kind !== 'server') {
      const deviceId = target.kind === 'self' ? undefined : target.deviceId;
      const { directory } = this.options;
      return (deviceId === undefined ? directory.self : directory.find(deviceId))?.label ?? null;
    }
    const server = servers.find((s) => s.entry.origin === target.origin);
    const devices = server?.listing.kind === 'listed' ? server.listing.devices : [];
    return devices.find((device) => device.id === target.keyId)?.label ?? null;
  }

  private authorizeRevoke(plan: Plan, current: boolean): Promise<StepUpGrant | null> {
    const servers = plan.reaches.map((reach) => reach.entry.name);
    return this.options.stepUp.authorize({
      action: 'revokeDevice',
      device: plan.label,
      current,
      servers,
    });
  }

  private async revokeOne(
    reach: Reach,
    how: { grant: StepUpGrant; deviceId: string | null; label: string | null; self: boolean },
  ): Promise<ServerOutcome> {
    const result = await revokeOn(this.options, reach, how.grant);
    const outcome = revokeOutcome(result, how.self);
    const { origin, fingerprint, name } = reach.entry;
    if (outcome.outcome === 'pending') {
      const { deviceId, label, self } = how;
      const { keyId } = reach;
      await this.options.queue.add({ origin, fingerprint, name, keyId, label, deviceId, self });
    }
    return { origin, name, ...outcome };
  }

  private async renameEverywhere(action: {
    target: DeviceTarget;
    plan: Plan;
    label: string;
    grant: StepUpGrant;
  }): Promise<DeviceAction> {
    const { target, plan, label, grant } = action;
    const servers = await Promise.all(
      plan.reaches.map(async (reach): Promise<ServerOutcome> => {
        const result = await renameOn(this.options, reach, { label, grant });
        const { origin, name } = reach.entry;
        return result.ok
          ? { origin, name, outcome: 'done' }
          : { origin, name, outcome: 'failed', reason: result.reason };
      }),
    );
    if (target.kind !== 'server') {
      const { directory } = this.options;
      const deviceId = target.kind === 'self' ? directory.self.deviceId : target.deviceId;
      await directory.rename(deviceId, label);
      await this.tell((hooks) => hooks.renamed(deviceId, label));
    }
    this.options.changed();
    return { outcome: 'done', servers };
  }

  /** Tells the hooks; siblings missing a change is no reason to fail the action. */
  private async tell(call: (hooks: DeviceHooks) => Promise<void>): Promise<void> {
    try {
      await (this.hooks && call(this.hooks));
    } catch (error) {
      console.warn('Could not tell the linked devices', error);
    }
  }

  private async forget(origin: string): Promise<void> {
    this.options.sessions.forget(origin);
    await this.options.forget(origin);
  }
}

const DECLINED: DeviceAction = { outcome: 'declined' };

/** Whether a server processed a revocation, or will from the queue. */
const isUnderway = ({ outcome }: ServerOutcome) => outcome === 'done' || outcome === 'pending';

/** Whether an action can try `keyId` on `server`: listed there, or the server is unreachable. */
function reachable({ entry, listing }: ServerListing, keyId: number): boolean {
  if (entry.signedOut) {
    return false;
  }
  if (listing.kind === 'listed') {
    return listing.devices.some((device) => device.id === keyId);
  }
  return listing.kind === 'unreachable';
}
