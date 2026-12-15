// The person's devices as the renderer sees them (ADR 0029, 0031): merged from every
// joined server by the main process, which alone holds keys, sibling keys and device ids.
// The renderer names a device by an opaque `ref` and never learns its device id, its
// sibling keys or a signature: a device id is the same on every server, so a renderer
// that could read it could link the person's memberships (identity §11).

import { type ApiOf, call, event, type Group } from './bridge-contract';
import type { ServerFailure } from './servers';
import type { NoticeRetry, ShareOutcome, SiblingNotice } from './sibling-sync';

/** An opaque handle on a device, valid while the app runs. */
export type DeviceRef = string;

/** Where a device stands on one joined server. */
export type DeviceStanding =
  /** The server lists the device's key: it can use the server. */
  | 'enrolled'
  /** The server no longer lists the key, or refused it as revoked. */
  | 'revoked'
  /** A revocation waits in the queue: the server has not processed it yet. */
  | 'pending'
  /** The device has no key on this server yet: the server has not been told of it. */
  | 'notTold'
  /** The server could not be asked just now. */
  | 'unreachable'
  /** The server predates devices (no `devices` identity feature): it needs an update. */
  | 'unsupported';

/** A device on one server. */
export interface DeviceOnServer {
  readonly origin: string;
  /** The community's name, so the list can say which server is pending. */
  readonly name: string;
  readonly standing: DeviceStanding;
  /** Unix seconds at 00:00 UTC of the key's last sign-in there, when the server knows it. */
  readonly lastSeenAt?: number;
}

/** One device, merged across servers. */
export interface LinkedDevice {
  readonly ref: DeviceRef;
  /** The device this app runs on. */
  readonly current: boolean;
  /**
   * Whether this device is one this device knows across servers (itself or a linked
   * sibling). A device the directory does not know, such as one an admin enrolled, is
   * listed once per server, with that one server in `servers`.
   */
  readonly known: boolean;
  /** The name the person gave it; `null` for none. */
  readonly label: string | null;
  /** Unix seconds when it was linked, or enrolled on its one server; `null` if unknown. */
  readonly linkedAt: number | null;
  /** The device that linked it, if it is listed too. */
  readonly linkedBy: DeviceRef | null;
  /** The newest `lastSeenAt` among its servers; `null` if none says. */
  readonly lastActiveAt: number | null;
  readonly servers: readonly DeviceOnServer[];
}

export interface DeviceList {
  /** This device first, then the others, oldest first. */
  readonly devices: readonly LinkedDevice[];
}

/** What happened on one server when acting on a device. */
export type ServerOutcome =
  | { readonly origin: string; readonly name: string; readonly outcome: 'done' }
  /** Not delivered yet: queued, retried until the server processes it. */
  | { readonly origin: string; readonly name: string; readonly outcome: 'pending' }
  /** `409 last_device`: the only device on that server cannot be revoked; leave instead. */
  | { readonly origin: string; readonly name: string; readonly outcome: 'lastDevice' }
  | {
      readonly origin: string;
      readonly name: string;
      readonly outcome: 'failed';
      readonly reason: ServerFailure['reason'];
    };

/** The outcome of renaming, revoking or signing out. */
export type DeviceAction =
  | { readonly outcome: 'done'; readonly servers: readonly ServerOutcome[] }
  /** The person said no in the native dialog; nothing was signed or sent. */
  | { readonly outcome: 'declined' }
  /** The ref names no listed device, the label is not one, or no server can act on it. */
  | { readonly outcome: 'invalid' };

/**
 * `window.partycast.devices`. Every action that changes a device on a server signs a
 * step-up proof (identity §12) in the main process after the person confirms in a native
 * dialog that names the action, the device and the servers; the renderer only asks.
 */
export const devicesContract = {
  /** The person's devices, asked of every joined server now. */
  list: call<[], DeviceList>(),
  /** Renames a device on every server that lists it, and in this device's directory. */
  rename: call<[ref: DeviceRef, label: string], DeviceAction>(),
  /**
   * Revokes a device on every server that lists it. Servers that cannot be reached get it
   * later from the queue, and list it as `pending` until then. Revoking this device is
   * `signOut`.
   */
  revoke: call<[ref: DeviceRef], DeviceAction>(),
  /**
   * "Sign out this device": revokes this device on every server and forgets each server
   * that processed or queued it. A server where it is the last device (`lastDevice`) is
   * kept: leaving it is the way out. The caller lists the servers again afterwards.
   */
  signOut: call<[], DeviceAction>(),
  /** Calls `listener` whenever the list may have changed: a `devicesUpdated`, the queue. */
  onChange: event(),
  /** The renderer received `devicesUpdated` from `origin`: the list is refreshed. */
  updated: call<[origin: string]>(),
  /**
   * The renderer's connection to `origin` closed with 4009. The main process checks with
   * the server itself and, if this device was revoked there, marks the server signed out:
   * it no longer signs in to it. Resolves whether it was.
   */
  revoked: call<[origin: string], boolean>(),
  /**
   * The renderer received `inbox` or `ready` from `origin` (ADR 0032). The main process
   * reads this device's inbox there over its own session; the renderer passes no content.
   */
  inbox: call<[origin: string]>(),
  /** What linked devices keeping each other up to date needs the person to see. */
  notices: call<[], readonly SiblingNotice[]>(),
  /** Tries again to join with an invitation a sibling sent. */
  retryNotice: call<[ref: string], NoticeRetry>(),
  /** Forgets a notice the person has seen. */
  dismissNotice: call<[ref: string], boolean>(),
  /**
   * Invites the linked devices not on `origin` yet to join it, after the person confirms
   * in a native dialog: a server that could not be reached when they were linked.
   */
  shareServer: call<[origin: string], ShareOutcome>(),
} satisfies Group;

export type LinkedDevicesApi = ApiOf<typeof devicesContract>;

/** Labels follow the nickname rules on the server; the client refuses longer ones unsent. */
export const MAX_LABEL_LENGTH = 256;
