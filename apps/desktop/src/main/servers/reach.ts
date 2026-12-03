// Reaching a server by its address alone (joining.md §4), for joining with the server
// password or a request, or for recovering, where nobody handed the person an invitation
// link. It turns an address and an optional fingerprint into a pin the person confirmed,
// or a typed refusal. Nothing is sent to the server but `GET` of its discovery document
// until the person has confirmed, in a native dialog, the community's name, its origin
// and its fingerprint. An origin this device already pins keeps its pin: a different
// fingerprint, given or presented, is `pin_conflict`, never a silent re-pin.

import type { Result } from '../../shared/servers';
import { parseAddress, parseFingerprint } from './address';
import type { ServerNetwork } from './network';
import type { RateLimit } from './rate-limit';
import { failure, success } from './result';
import { type DiscoveredServer, discover, discoverUnpinned, type Pin } from './sign-in';

export interface ReachRequest {
  /** The server's address as typed. */
  readonly address: string;
  /** The fingerprint as typed, if the person was given one; empty for none. */
  readonly fingerprint: string;
}

/** What the person is asked before this device trusts a server it reached by address. */
export interface ReachConfirmation {
  readonly name: string;
  readonly origin: string;
  readonly fingerprint: string;
  /** The person typed this fingerprint, and the server presented it. */
  readonly given: boolean;
  /** This device forgot another fingerprint for the origin since the app started. */
  readonly repin: boolean;
}

export interface ReachPorts {
  readonly network: ServerNetwork;
  /** Counts each request that makes the main process contact a server. */
  readonly limit: RateLimit;
  /** The fingerprint this device pins for `origin`, if any. */
  pinned(origin: string): string | undefined;
  /** Whether this device forgot a fingerprint for `origin` since the app started. */
  forgotten(origin: string): boolean;
  /** Asks the person in a native dialog; resolves `true` on their yes. */
  confirm(details: ReachConfirmation): Promise<boolean>;
}

export interface ReachedServer {
  readonly pin: Pin;
  readonly server: DiscoveredServer;
  /** The origin was pinned already, so nobody was asked. */
  readonly known: boolean;
}

export async function reachServer(
  ports: ReachPorts,
  request: ReachRequest,
): Promise<Result<ReachedServer>> {
  const origin = parseAddress(request.address);
  const given = parseFingerprint(request.fingerprint);
  if (origin === undefined) {
    return failure('invalid_address');
  }
  if (given === null) {
    return failure('invalid_fingerprint');
  }
  const pinned = ports.pinned(origin);
  if (pinned !== undefined) {
    return reachPinned(ports, { origin, fingerprint: pinned }, given);
  }
  if (!ports.limit.take()) {
    return failure('rate_limited');
  }
  const found = await (given === undefined
    ? discoverUnpinned(ports.network, origin)
    : discoverGiven(ports.network, { origin, fingerprint: given }));
  return found.ok ? confirmed(ports, found.value, given !== undefined) : found;
}

/** A pinned origin: the pin decides, and a different fingerprint is a conflict. */
async function reachPinned(
  ports: ReachPorts,
  pin: Pin,
  given: string | undefined,
): Promise<Result<ReachedServer>> {
  if (given !== undefined && given !== pin.fingerprint) {
    return failure('pin_conflict');
  }
  if (!ports.limit.take()) {
    return failure('rate_limited');
  }
  const server = await discover(ports.network, pin);
  if (!server.ok) {
    return server.reason === 'fingerprint_mismatch' ? failure('pin_conflict') : server;
  }
  return success({ pin, server: server.value, known: true });
}

async function discoverGiven(network: ServerNetwork, pin: Pin) {
  const server = await discover(network, pin);
  return server.ok ? success({ pin, server: server.value }) : server;
}

/** The server once the person said yes in the native dialog; `cancelled` otherwise. */
async function confirmed(
  ports: ReachPorts,
  found: { readonly pin: Pin; readonly server: DiscoveredServer },
  given: boolean,
): Promise<Result<ReachedServer>> {
  const { pin, server } = found;
  const repin = ports.forgotten(pin.origin);
  const yes = await ports.confirm({ name: server.name, ...pin, given, repin });
  return yes ? success({ ...found, known: false }) : failure('cancelled');
}
