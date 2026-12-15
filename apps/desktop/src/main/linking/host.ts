// The host device's side of linking (ADR 0030): it opens a slot on one of its servers
// that relays pairing, runs the handshake, asks its person to compare the digits, reads
// the new device's description, makes the device invitations after a step-up dialog,
// sends the bundle, and records the new sibling and its key id on each server it joins.
// Nothing secret is sent before both the comparison and the step-up are confirmed here.

import { formatPairingLink, formatShortCode } from '@partycast/identity';

import type { LinkingInvite } from '../../shared/device-linking';
import type { DeviceDirectory } from '../devices/directory';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import { success } from '../servers/result';
import { type BundleDevice, bundleMessage, PICTURE_CHUNK } from './bundle';
import { hostHandshake, SecureChannel } from './channel';
import { type ConfirmComparison, compareDigits } from './comparison';
import { hostBundle } from './host-bundle';
import { type InvitationPorts, type Invited, inviteEverywhere } from './invitations';
import { deviceFields, parseConfirmed, parseReport } from './messages';
import { type LinkProgress, statusOfError } from './progress';
import { PairingEnded, RelayClient, relayUrl, type Timers } from './relay';
import type { ConnectRelay } from './relay-socket';
import type { SharedProfile } from './share';
import { type OpenedSlot, openSlot } from './wire';

/** Past the slot's stated end, the relay should have ended it; this long more is allowed. */
export const RELAY_GRACE_MS = 30_000;

export interface HostPorts extends InvitationPorts {
  readonly registry: Pick<ServerRegistry, 'list'>;
  readonly directory: Pick<
    DeviceDirectory,
    'self' | 'siblings' | 'addSibling' | 'setKeyId' | 'find' | 'recovery'
  >;
  readonly connect: ConnectRelay;
  readonly timers: Timers;
  /** Unix seconds. */
  readonly now: () => number;
  readonly compare: ConfirmComparison;
  /** The profile, settings and picture to share, read when the bundle is built. */
  readonly share: () => Promise<SharedProfile>;
  /** Tells the main window the device list changed. */
  readonly changed: () => void;
  /** Tells this device's other siblings of the device it linked (ADR 0032). */
  readonly announce?: (device: BundleDevice) => Promise<void>;
}

/** A slot open on a server, with the session token the host connects with. */
export interface HostSlot extends OpenedSlot {
  readonly entry: ServerEntry;
  readonly token: string;
  readonly invite: LinkingInvite;
}

/** The first joined server that relays pairing and opens a slot; `undefined` if none does. */
export async function openHostSlot(ports: HostPorts): Promise<HostSlot | undefined> {
  for (const entry of ports.registry.list()) {
    if (entry.signedOut) {
      continue;
    }
    const opened = await ports.sessions.run(entry, async (session) => {
      if (!session.pairing) {
        return success(null);
      }
      const slot = await openSlot(ports.network, { origin: entry.origin, token: session.token });
      return slot.ok ? success({ ...slot.value, token: session.token }) : slot;
    });
    const invite = opened.ok && opened.value ? inviteOf(entry, opened.value) : undefined;
    if (opened.ok && opened.value && invite) {
      return { entry, ...opened.value, invite };
    }
  }
  return undefined;
}

function inviteOf(entry: ServerEntry, { slot, expiresAt }: OpenedSlot): LinkingInvite | undefined {
  const pairing = { relay: entry.origin, slot };
  const link = formatPairingLink(pairing, entry.fingerprint);
  const code = formatShortCode(pairing);
  const relay = { origin: entry.origin, name: entry.name };
  return link && code ? { relay, link, code, expiresAt } : undefined;
}

/** Runs the host's side on `slot` to its end, reporting to `progress`. */
export async function runHost(
  ports: HostPorts,
  host: { slot: HostSlot; progress: LinkProgress; signal: AbortSignal },
): Promise<void> {
  const { slot, progress, signal } = host;
  const relay = new RelayClient({
    connect: ports.connect,
    url: relayUrl(slot.entry.origin, slot.slot),
    hello: { type: 'host', token: slot.token },
    timers: ports.timers,
    lifetimeMs: Math.max(0, slot.expiresAt - ports.now()) * 1000 + RELAY_GRACE_MS,
    signal,
  });
  try {
    const context = { slot: slot.slot, relay: slot.entry.origin };
    const handshake = await hostHandshake(relay, context, () => undefined);
    progress.phase('comparing');
    const question = {
      role: 'host',
      digits: handshake.comparisonCode,
      relay: slot.entry.name,
    } as const;
    await compareDigits({ confirm: ports.compare, relay, timers: ports.timers, question });
    const channel = new SecureChannel(relay, handshake.confirm());
    await share(ports, channel, progress);
  } finally {
    relay.close();
  }
}

/** After the comparison: the guest's description, the invitations, the bundle, reports. */
async function share(ports: HostPorts, channel: SecureChannel, progress: LinkProgress) {
  const guest = parseConfirmed(await channel.receive());
  const { self } = ports.directory;
  if (!guest || guest.deviceId === self.deviceId) {
    throw new PairingEnded('malformed');
  }
  progress.peer(guest.label);
  progress.phase('transferring');
  const entries = ports.registry.list().filter((entry) => !entry.signedOut);
  const invited = await inviteEverywhere(ports, entries, guest.label);
  if (!invited) {
    throw new PairingEnded('declined');
  }
  progress.servers(invited.map(serverProgress));
  const shared = await ports.share();
  channel.send(bundleMessage(hostBundle(ports, { guest, invited, shared })));
  sendPicture(channel, shared.picture);
  const linkedBy = self.deviceId;
  await ports.directory.addSibling({ ...guest, linkedBy, linkedAt: ports.now(), keyIds: {} });
  ports.changed();
  progress.phase('enrolling');
  try {
    await followReports(ports, { channel, invited, guest: guest.deviceId, progress });
  } finally {
    await announce(ports, invited, guest.deviceId);
  }
  progress.phase('done');
}

/** The new device as the other siblings learn it: with its key ids, by fingerprint. */
async function announce(ports: HostPorts, invited: readonly Invited[], deviceId: string) {
  const known = ports.directory.find(deviceId);
  if (!(ports.announce && known && 'keyIds' in known)) {
    return;
  }
  const fingerprints = new Map(invited.map(({ entry }) => [entry.origin, entry.fingerprint]));
  const keys = Object.fromEntries(
    Object.entries(known.keyIds).flatMap(([origin, id]) => {
      const fingerprint = fingerprints.get(origin);
      return fingerprint ? [[fingerprint, id]] : [];
    }),
  );
  const { linkedBy, linkedAt } = known;
  try {
    await ports.announce({ ...deviceFields(known), linkedBy, linkedAt, keys });
  } catch (error) {
    console.warn('Could not tell the other devices of the one linked', error);
  }
}

const named = ({ origin, name }: ServerEntry) => ({ origin, name });

const serverProgress = ({ entry, status, reason }: Invited) => ({
  ...named(entry),
  status,
  ...(reason ? { reason } : {}),
});

function sendPicture(channel: SecureChannel, picture: Uint8Array | undefined): void {
  for (let start = 0; picture && start < picture.length; start += PICTURE_CHUNK) {
    const data = Buffer.from(picture.subarray(start, start + PICTURE_CHUNK)).toString('base64url');
    channel.send({ t: 'picture', data });
  }
}

/** The guest's reports, one per invited server, until `done`. */
async function followReports(
  ports: HostPorts,
  follow: {
    channel: SecureChannel;
    invited: readonly Invited[];
    guest: string;
    progress: LinkProgress;
  },
): Promise<void> {
  const { channel, guest, progress } = follow;
  const waiting = new Map(
    follow.invited.flatMap(({ entry, invitation }) =>
      invitation ? [[entry.fingerprint, entry]] : [],
    ),
  );
  for (;;) {
    const report = parseReport(await channel.receive());
    if (report?.t === 'done') {
      return;
    }
    const entry = report && waiting.get(report.fingerprint);
    if (!(report && entry)) {
      throw new PairingEnded('malformed');
    }
    waiting.delete(report.fingerprint);
    if (report.t === 'enrolled') {
      await ports.directory.setKeyId(guest, entry.origin, report.keyId);
      progress.server(entry.origin, 'joined');
      ports.changed();
    } else {
      progress.server(entry.origin, statusOfError(report.error), report.error);
    }
  }
}
