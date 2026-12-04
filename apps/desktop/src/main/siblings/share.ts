// Sharing a server this device joined with its siblings (ADR 0032, "joining later"): one
// device invitation there per sibling not on it yet, each sent sealed in a `serverJoined`
// on the servers this device shares with that sibling. Making an invitation needs a
// step-up proof (chat.md §11), so the person confirms once, in a native dialog that names
// the server and the devices, right after the join they just made; nothing is signed
// without it. A sibling this device cannot reach on any server is not invited: the
// message could not be delivered.

import type { ShareOutcome } from '../../shared/sibling-sync';
import type { DeviceDirectory } from '../devices/directory';
import type { SiblingDevice } from '../devices/directory-file';
import type { DeviceSessions } from '../devices/sessions';
import type { StepUpGrant, StepUpService } from '../devices/step-up';
import { listDevices } from '../devices/wire';
import { makeDeviceInvitation } from '../linking/wire';
import type { ServerNetwork } from '../servers/network';
import type { ServerEntry, ServerRegistry } from '../servers/registry';
import { type SiblingSender, sharedServers } from './sender';

/** A sibling invitation lives as long as a server keeps the message that carries it. */
export const SIBLING_INVITATION_LIFETIME_S = 30 * 24 * 60 * 60;

export interface SharePorts {
  readonly network: ServerNetwork;
  readonly registry: Pick<ServerRegistry, 'get' | 'list' | 'patch'>;
  readonly directory: Pick<DeviceDirectory, 'current'>;
  readonly sessions: Pick<DeviceSessions, 'run'>;
  readonly stepUp: Pick<StepUpService, 'authorize'>;
  readonly sender: Pick<SiblingSender, 'send'>;
}

/** Invites every reachable sibling not on `origin` yet, once the person confirms. */
export async function shareServer(ports: SharePorts, origin: string): Promise<ShareOutcome> {
  const entry = ports.registry.get(origin);
  const servers = ports.registry.list();
  const recipients = entry && !entry.signedOut ? invitees(ports, servers, entry) : [];
  if (!entry || recipients.length === 0) {
    return 'nothing';
  }
  const grant = await ports.stepUp.authorize({
    action: 'shareServer',
    server: entry.name,
    devices: recipients.map((sibling) => sibling.label),
  });
  if (!grant) {
    return 'declined';
  }
  const keyId = await ownKeyId(ports, entry);
  let sent = 0;
  for (const sibling of recipients) {
    sent += (await invite(ports, { entry, keyId, grant, sibling })) ? 1 : 0;
  }
  return sent > 0 ? 'shared' : 'nothing';
}

/** The siblings without a key id on `entry` that share another server with this device. */
function invitees(
  ports: SharePorts,
  servers: readonly ServerEntry[],
  entry: ServerEntry,
): SiblingDevice[] {
  return ports.directory.current.filter(
    (sibling) =>
      sibling.keyIds[entry.origin] === undefined && sharedServers(servers, sibling).length > 0,
  );
}

/** This device's key id on `entry`, learned now if the registry does not have it. */
async function ownKeyId(ports: SharePorts, entry: ServerEntry): Promise<number | undefined> {
  if (entry.keyId !== undefined) {
    return entry.keyId;
  }
  const listed = await ports.sessions.run(entry, (session) =>
    listDevices(ports.network, { origin: entry.origin, token: session.token }),
  );
  const current = listed.ok ? listed.value.find((device) => device.current) : undefined;
  if (current) {
    await ports.registry.patch(entry.origin, { keyId: current.id });
  }
  return current?.id;
}

/** Makes one invitation for `sibling` and sends it; whether it was sent. */
async function invite(
  ports: SharePorts,
  to: {
    entry: ServerEntry;
    keyId: number | undefined;
    grant: StepUpGrant;
    sibling: SiblingDevice;
  },
): Promise<boolean> {
  const { entry, keyId, grant, sibling } = to;
  const made = await ports.sessions.run(entry, async ({ token, serverKey }) => {
    const proof = await grant.proof({ ...entry, serverKey }, { action: 'deviceInvitation' });
    const request = { origin: entry.origin, token, expiresIn: SIBLING_INVITATION_LIFETIME_S };
    return proof.ok
      ? makeDeviceInvitation(ports.network, { ...request, proof: proof.value })
      : proof;
  });
  if (!made.ok) {
    console.warn(`Could not make a device invitation on ${entry.origin}: ${made.reason}`);
    return false;
  }
  const { origin, fingerprint, key, name } = entry;
  const { code: invitation, expiresAt } = made.value;
  const own = keyId === undefined ? {} : { keyId };
  const body = { origin, fingerprint, key, name, invitation, expiresAt, ...own };
  const reached = await ports.sender.send({ type: 'serverJoined', body }, [sibling.deviceId]);
  return reached > 0;
}
