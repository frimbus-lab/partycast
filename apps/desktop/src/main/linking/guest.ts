// The new device's side of linking (ADR 0030): it reads a short code or an app link,
// looks the relay up without pinning it, asks its person before connecting (always: a
// link the operating system delivered may come from any web page, and a device tricked
// into being linked would take a stranger's devices for its own), commits first, and
// once its person confirms the digits sends its description. Then it joins each server
// of the bundle with its device invitation, reports each to the host, and keeps the
// siblings, profile and settings the bundle carries.

import { type PairingInvite, parsePairingInvite } from '@partycast/identity';

import type {
  LinkingJoin,
  LinkServerProgress,
  LinkServerStatus,
} from '../../shared/device-linking';
import type { Result, ServerSession } from '../../shared/servers';
import type { DeviceDirectory } from '../devices/directory';
import { listDevices } from '../devices/wire';
import type { ServerNetwork } from '../servers/network';
import type { ServerService } from '../servers/service';
import { type Bundle, type BundleServer, type KeyIds, PICTURE_CHUNK, parseBundle } from './bundle';
import { guestHandshake, SecureChannel } from './channel';
import { type ConfirmComparison, compareDigits } from './comparison';
import { deviceFields } from './messages';
import { type LinkProgress, statusOfError } from './progress';
import { decodeBase64url, PairingEnded, RelayClient, relayUrl, type Timers } from './relay';
import type { ConnectRelay } from './relay-socket';
import type { JoinRelayQuestion } from './text';
import { discoverRelay } from './wire';

/** A slot lives 10 minutes (joining §6); a guest waits no longer, with some grace. */
export const GUEST_LIFETIME_MS = 10 * 60 * 1000 + 30_000;

export interface GuestPorts {
  readonly network: ServerNetwork;
  readonly connect: ConnectRelay;
  readonly timers: Timers;
  /** Unix seconds. */
  readonly now: () => number;
  readonly compare: ConfirmComparison;
  /** Asks before connecting to the relay a code or a link named. */
  readonly confirmJoin: (question: JoinRelayQuestion) => Promise<boolean>;
  readonly directory: Pick<DeviceDirectory, 'self' | 'addSibling' | 'linked' | 'setRecovery'>;
  readonly servers: Pick<ServerService, 'enroll'>;
  /** Applies the bundle's profile and settings, once the relay is left. */
  readonly apply: (bundle: Bundle, picture: Uint8Array | undefined) => Promise<void>;
  /** Tells the main window the device list changed. */
  readonly changed: () => void;
}

/** A pairing the guest may connect to: where, and the relay's name. */
export interface GuestTarget {
  readonly invite: PairingInvite;
  readonly name: string;
}

/** Checks `text` and the relay, and asks the person; a target, or why not. */
export async function prepareGuest(
  ports: GuestPorts,
  text: string,
): Promise<GuestTarget | Exclude<LinkingJoin, { outcome: 'connecting' }>> {
  const typed = text.trim();
  const invite = parsePairingInvite(typed);
  if (!invite) {
    return { outcome: 'invalidCode' };
  }
  const relay = await discoverRelay(ports.network, invite.relay);
  if (!relay.ok) {
    const down = relay.reason === 'unreachable' || relay.reason === 'server_down';
    return { outcome: down ? 'unreachable' : 'unsupported' };
  }
  if (invite.fingerprint !== undefined && invite.fingerprint !== relay.value.fingerprint) {
    return { outcome: 'relayMismatch' };
  }
  if (!relay.value.pairing) {
    return { outcome: 'unsupported' };
  }
  const { name, fingerprint } = relay.value;
  const asked = await ports.confirmJoin({ name, origin: invite.relay, fingerprint });
  return asked ? { invite, name } : { outcome: 'cancelled' };
}

/** A server the guest could not join for a reason it may retry: the code stays here. */
export interface Retryable {
  readonly server: BundleServer & { readonly invitation: string };
  readonly label: string | null;
}

/** Runs the guest's side to its end; resolves the servers refused as `keyInUse`. */
export async function runGuest(
  ports: GuestPorts,
  guest: { target: GuestTarget; label: string | null; progress: LinkProgress; signal: AbortSignal },
): Promise<Retryable[]> {
  const { target, label, progress, signal } = guest;
  const { relay: origin, slot } = target.invite;
  const relay = new RelayClient({
    connect: ports.connect,
    url: relayUrl(origin, slot),
    hello: { type: 'guest' },
    timers: ports.timers,
    lifetimeMs: GUEST_LIFETIME_MS,
    signal,
  });
  try {
    const handshake = await guestHandshake(relay, { slot, relay: origin });
    progress.phase('comparing');
    const question = {
      role: 'guest',
      digits: handshake.comparisonCode,
      relay: target.name,
    } as const;
    await compareDigits({ confirm: ports.compare, relay, timers: ports.timers, question });
    const channel = new SecureChannel(relay, handshake.confirm());
    channel.send({ t: 'confirmed', device: deviceFields({ ...ports.directory.self, label }) });
    progress.phase('transferring');
    return await receive(ports, { channel, label, progress });
  } finally {
    relay.close();
  }
}

async function receive(
  ports: GuestPorts,
  guest: { channel: SecureChannel; label: string | null; progress: LinkProgress },
): Promise<Retryable[]> {
  const { channel, label, progress } = guest;
  const bundle = parseBundle(await channel.receive());
  if (!bundle || bundle.from.deviceId === ports.directory.self.deviceId) {
    throw new PairingEnded('malformed');
  }
  const picture = await receivePicture(channel, bundle.profile.picture);
  progress.peer(bundle.from.label);
  progress.servers(bundle.servers.map(initial));
  await keepSiblings(ports, bundle, label);
  progress.phase('enrolling');
  const joining = bundle.servers.flatMap((s) =>
    s.invitation ? [{ ...s, invitation: s.invitation }] : [],
  );
  const results = await Promise.all(
    joining.map((server) => enrollAndReport(ports, { server, label, channel, progress })),
  );
  channel.send({ t: 'done' });
  channel.close();
  await ports.apply(bundle, picture);
  progress.phase('done');
  return results.flatMap((retry) => (retry ? [retry] : []));
}

function initial(server: BundleServer): LinkServerProgress {
  const status: LinkServerStatus = server.invitation ? 'pending' : 'notInvited';
  return { origin: server.origin, name: server.name, status };
}

/** The default picture's `picture` messages, up to `size` bytes in all. */
async function receivePicture(channel: SecureChannel, size: number | undefined) {
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (size !== undefined && received < size) {
    const { t, data } = await channel.receive();
    const bytes = t === 'picture' && typeof data === 'string' ? decodeBase64url(data) : undefined;
    if (
      !bytes ||
      bytes.length === 0 ||
      bytes.length > PICTURE_CHUNK ||
      received + bytes.length > size
    ) {
      throw new PairingEnded('malformed');
    }
    chunks.push(bytes);
    received += bytes.length;
  }
  return size === undefined ? undefined : new Uint8Array(Buffer.concat(chunks));
}

/** Stores the host and its other devices as siblings, and this device as linked by it. */
async function keepSiblings(ports: GuestPorts, bundle: Bundle, label: string | null) {
  const origins = new Map(bundle.servers.map((server) => [server.fingerprint, server.origin]));
  const keyIds = (keys: KeyIds) =>
    Object.fromEntries(
      Object.entries(keys).flatMap(([fingerprint, id]) => {
        const origin = origins.get(fingerprint);
        return origin ? [[origin, id]] : [];
      }),
    );
  const { directory, now } = ports;
  const { from } = bundle;
  const host = { ...deviceFields(from), linkedBy: null, linkedAt: now() };
  await directory.addSibling({ ...host, keyIds: keyIds(from.keys) });
  for (const device of bundle.devices.filter((d) => d.deviceId !== from.deviceId)) {
    const { linkedBy, linkedAt } = device;
    const sibling = { ...deviceFields(device), linkedBy, linkedAt };
    await directory.addSibling({ ...sibling, keyIds: keyIds(device.keys) });
  }
  await directory.linked({ label, linkedBy: from.deviceId, linkedAt: now() });
  if (bundle.recovery) {
    await directory.setRecovery(bundle.recovery);
  }
  ports.changed();
}

/** Joins one server and reports it to the host and the renderer. */
async function enrollAndReport(
  ports: GuestPorts,
  join: {
    server: Retryable['server'];
    label: string | null;
    channel: SecureChannel;
    progress: LinkProgress;
  },
): Promise<Retryable | undefined> {
  const { server, label, channel, progress } = join;
  const outcome = await enrollOn(ports, server, label);
  const { fingerprint, origin } = server;
  if (outcome.joined) {
    // Joined, but the key id could not be read: the host learns it later (ADR 0032).
    const { keyId } = outcome;
    channel.send(
      keyId === undefined
        ? { t: 'failed', fingerprint, error: 'unreachable' }
        : { t: 'enrolled', fingerprint, keyId },
    );
    progress.server(origin, 'joined');
    // The window lists its servers when told of a change: without this it would list them
    // once, before this device joined any, and never connect to the ones it joined.
    ports.changed();
    return undefined;
  }
  channel.send({ t: 'failed', fingerprint, error: outcome.error });
  progress.server(origin, statusOfError(outcome.error), outcome.error);
  return outcome.error === 'key_in_use' ? { server, label } : undefined;
}

/** Signs in to `server` with its invitation; this device's key id there, or the error. */
export async function enrollOn(
  ports: Pick<GuestPorts, 'servers' | 'network'>,
  server: Retryable['server'],
  label: string | null,
): Promise<{ joined: true; keyId?: number } | { joined: false; error: string }> {
  const enrolled = await ports.servers.enroll(server, server.invitation, label);
  if (!enrolled.ok) {
    return { joined: false, error: errorOf(enrolled) };
  }
  const { origin } = server;
  const devices = await listDevices(ports.network, { origin, token: enrolled.value.token });
  const current = devices.ok ? devices.value.find((device) => device.current) : undefined;
  return current ? { joined: true, keyId: current.id } : { joined: true };
}

function errorOf(result: Exclude<Result<ServerSession>, { ok: true }>): string {
  switch (result.reason) {
    case 'feature_disabled':
      return 'unsupported';
    case 'pin_conflict':
      return 'pinConflict';
    case 'server_down':
      return 'unreachable';
    default:
      return result.reason;
  }
}
