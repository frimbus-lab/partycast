// The person's devices merged across servers (ADR 0031): this device and its siblings
// from the directory, matched on each server by their key ids, and every other device a
// server lists, once per server, since nothing links it to the others. Pure.

import { randomUUID } from 'node:crypto';
import type { Device } from '@partycast/protocol';

import type {
  DeviceOnServer,
  DeviceRef,
  DeviceStanding,
  LinkedDevice,
} from '../../shared/linked-devices';
import type { ServerEntry } from '../servers/registry';
import type { DirectoryDevice, SiblingDevice } from './directory-file';
import type { PendingRevocation } from './queue-file';

/** What a server said when asked for its devices. */
export type Listing =
  | { readonly kind: 'listed'; readonly devices: readonly Device[] }
  | { readonly kind: 'unreachable' | 'unsupported' | 'revoked' };

export interface ServerListing {
  readonly entry: ServerEntry;
  readonly listing: Listing;
}

/** A device the main process can act on: this one, a sibling, or a key one server lists. */
export type DeviceTarget =
  | { readonly kind: 'self' }
  | { readonly kind: 'sibling'; readonly deviceId: string }
  | { readonly kind: 'server'; readonly origin: string; readonly keyId: number };

/** Opaque refs for targets, stable while the app runs, so no device id reaches the renderer. */
export class RefTable {
  private readonly refs = new Map<string, DeviceRef>();
  private readonly targets = new Map<DeviceRef, DeviceTarget>();

  ref(target: DeviceTarget): DeviceRef {
    const key = JSON.stringify(target);
    let ref = this.refs.get(key);
    if (ref === undefined) {
      ref = randomUUID();
      this.refs.set(key, ref);
      this.targets.set(ref, target);
    }
    return ref;
  }

  resolve(ref: unknown): DeviceTarget | undefined {
    return typeof ref === 'string' ? this.targets.get(ref) : undefined;
  }
}

export interface MergeInput {
  readonly self: DirectoryDevice;
  readonly siblings: readonly SiblingDevice[];
  readonly servers: readonly ServerListing[];
  readonly pending: readonly PendingRevocation[];
  readonly refs: RefTable;
}

/** This device first, then the others, oldest first. */
export function mergeDevices(input: MergeInput): LinkedDevice[] {
  const unknown = input.servers.flatMap((server) => unknownDevices(input, server));
  const others = [
    ...input.siblings.map((sibling) => siblingDevice(input, sibling)),
    ...unknown,
    ...pendingUnknown(input, new Set(unknown.map((device) => device.ref))),
  ];
  others.sort((a, b) => (a.linkedAt ?? 0) - (b.linkedAt ?? 0));
  return [selfDevice(input), ...others];
}

/** This device's key id on a server: the one the server marks current, or the stored one. */
export function selfKeyId({ entry, listing }: ServerListing): number | undefined {
  const current = listing.kind === 'listed' ? listing.devices.find((d) => d.current) : undefined;
  return current?.id ?? entry.keyId;
}

function selfDevice(input: MergeInput): LinkedDevice {
  const { self, servers, pending, refs } = input;
  const joined = servers.map((server) =>
    server.entry.signedOut
      ? onServer(server.entry, 'revoked')
      : standing(server, selfKeyId(server), pending),
  );
  const origins = new Set(servers.map((server) => server.entry.origin));
  const forgotten = pending
    .filter((p) => p.self && !origins.has(p.origin))
    .map((p) => ({ origin: p.origin, name: p.name, standing: 'pending' as const }));
  return device({
    ref: refs.ref({ kind: 'self' }),
    current: true,
    known: true,
    label: self.label,
    linkedAt: self.linkedAt,
    linkedBy: linkedBy(input, self.linkedBy),
    servers: [...joined, ...forgotten],
  });
}

function siblingDevice(input: MergeInput, sibling: SiblingDevice): LinkedDevice {
  const servers = input.servers.map((server) =>
    standing(server, sibling.keyIds[server.entry.origin], input.pending),
  );
  return device({
    ref: input.refs.ref({ kind: 'sibling', deviceId: sibling.deviceId }),
    current: false,
    known: true,
    label: sibling.label,
    linkedAt: sibling.linkedAt,
    linkedBy: linkedBy(input, sibling.linkedBy),
    servers,
  });
}

/** The devices `server` lists that are neither this device nor a sibling. */
function unknownDevices(input: MergeInput, server: ServerListing): LinkedDevice[] {
  const { entry, listing } = server;
  if (listing.kind !== 'listed') {
    return [];
  }
  const known = knownKeyIds(input, server);
  return listing.devices
    .filter((d) => !d.current && !known.has(d.id))
    .map((d) => ({
      ref: input.refs.ref({ kind: 'server', origin: entry.origin, keyId: d.id }),
      current: false,
      known: false,
      label: d.label ?? null,
      linkedAt: d.addedAt,
      linkedBy: d.addedBy === undefined ? null : keyRef(input, server, d.addedBy),
      lastActiveAt: d.lastSeenAt ?? null,
      servers: [standing(server, d.id, input.pending)],
    }));
}

/**
 * Revocations of devices the directory does not know, on servers that no longer list them
 * or cannot be asked now: still pending, so still shown.
 */
function pendingUnknown(input: MergeInput, shown: ReadonlySet<DeviceRef>): LinkedDevice[] {
  return input.pending
    .filter((p) => !p.self && p.deviceId === null)
    .map((p) => ({ p, ref: input.refs.ref({ kind: 'server', origin: p.origin, keyId: p.keyId }) }))
    .filter(({ ref }) => !shown.has(ref))
    .map(({ p, ref }) => ({
      ref,
      current: false,
      known: false,
      label: p.label,
      linkedAt: null,
      linkedBy: null,
      lastActiveAt: null,
      servers: [{ origin: p.origin, name: p.name, standing: 'pending' }],
    }));
}

/** The key ids on `server` of this device and its siblings. */
function knownKeyIds(input: MergeInput, server: ServerListing): Set<number> {
  const ids = input.siblings.map((sibling) => sibling.keyIds[server.entry.origin]);
  return new Set([selfKeyId(server), ...ids].filter((id) => id !== undefined));
}

/** The ref of whichever device holds `keyId` on `server`. */
function keyRef(input: MergeInput, server: ServerListing, keyId: number): DeviceRef {
  const { origin } = server.entry;
  if (selfKeyId(server) === keyId) {
    return input.refs.ref({ kind: 'self' });
  }
  const sibling = input.siblings.find((s) => s.keyIds[origin] === keyId);
  return sibling
    ? input.refs.ref({ kind: 'sibling', deviceId: sibling.deviceId })
    : input.refs.ref({ kind: 'server', origin, keyId });
}

function linkedBy(input: MergeInput, deviceId: string | null): DeviceRef | null {
  const listed = deviceId !== null && input.siblings.some((s) => s.deviceId === deviceId);
  return listed ? input.refs.ref({ kind: 'sibling', deviceId }) : null;
}

/** Where the device with `keyId` (if it has one there) stands on `server`. */
function standing(
  { entry, listing }: ServerListing,
  keyId: number | undefined,
  pending: readonly PendingRevocation[],
): DeviceOnServer {
  if (keyId === undefined) {
    return onServer(entry, listing.kind === 'listed' ? 'notTold' : listing.kind);
  }
  if (pending.some((p) => p.origin === entry.origin && p.keyId === keyId)) {
    return onServer(entry, 'pending');
  }
  if (listing.kind !== 'listed') {
    return onServer(entry, listing.kind);
  }
  const listed = listing.devices.find((d) => d.id === keyId);
  if (!listed) {
    return onServer(entry, 'revoked');
  }
  const seen = listed.lastSeenAt === undefined ? {} : { lastSeenAt: listed.lastSeenAt };
  return { ...onServer(entry, 'enrolled'), ...seen };
}

function onServer(entry: ServerEntry, standing: DeviceStanding): DeviceOnServer {
  return { origin: entry.origin, name: entry.name, standing };
}

/** `fields` with `lastActiveAt`, the newest day any of its servers saw it. */
function device(fields: Omit<LinkedDevice, 'lastActiveAt'>): LinkedDevice {
  const seen = fields.servers.flatMap((s) => (s.lastSeenAt === undefined ? [] : [s.lastSeenAt]));
  return { ...fields, lastActiveAt: seen.length === 0 ? null : Math.max(...seen) };
}
