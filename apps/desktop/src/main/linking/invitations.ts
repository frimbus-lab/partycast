// The host's device invitations for the device being linked (ADR 0029): one step-up
// confirmation names the new device and every server that lists devices, and only then
// does the main process sign a proof on each and make the invitation. A server that is
// unreachable, signed out or without the feature gets none, and is reported, not dropped.

import type { LinkServerStatus } from '../../shared/device-linking';
import type { Result } from '../../shared/servers';
import type { DeviceSession, DeviceSessions } from '../devices/sessions';
import type { StepUpGrant, StepUpService } from '../devices/step-up';
import type { ServerNetwork } from '../servers/network';
import type { ServerEntry } from '../servers/registry';
import { statusOfError } from './progress';
import { createDeviceInvitation } from './wire';

export interface InvitationPorts {
  readonly network: ServerNetwork;
  readonly sessions: Pick<DeviceSessions, 'session' | 'run'>;
  readonly stepUp: Pick<StepUpService, 'authorize'>;
}

/** One server's place in the bundle: invited, or why not. */
export interface Invited {
  readonly entry: ServerEntry;
  readonly status: LinkServerStatus;
  readonly reason?: string;
  /** The code, for `pending` only. */
  readonly invitation?: string;
}

/**
 * Invitations on every server in `entries` for the device `label`; `null` when the person
 * declined. Without a server that lists devices, nothing is asked or signed.
 */
export async function inviteEverywhere(
  ports: InvitationPorts,
  entries: readonly ServerEntry[],
  label: string | null,
): Promise<Invited[] | null> {
  const sessions = await Promise.all(entries.map((entry) => ports.sessions.session(entry)));
  const listing = entries.filter((_, index) => listsDevices(sessions[index]));
  let grant: StepUpGrant | null = null;
  if (listing.length > 0) {
    const servers = listing.map((entry) => entry.name);
    grant = await ports.stepUp.authorize({ action: 'deviceInvitation', device: label, servers });
    if (!grant) {
      return null;
    }
  }
  return Promise.all(entries.map((entry, index) => inviteOn(ports, entry, sessions[index], grant)));
}

function listsDevices(session: Result<DeviceSession> | undefined): boolean {
  return session?.ok === true && session.value.devices;
}

async function inviteOn(
  ports: InvitationPorts,
  entry: ServerEntry,
  session: Result<DeviceSession> | undefined,
  grant: StepUpGrant | null,
): Promise<Invited> {
  if (!session?.ok) {
    return failed(entry, session?.reason ?? 'unreachable');
  }
  if (!(session.value.devices && grant)) {
    return { entry, status: 'unsupported' };
  }
  const code = await ports.sessions.run(entry, async ({ token, serverKey }) => {
    const proof = await grant.proof({ ...entry, serverKey }, { action: 'deviceInvitation' });
    return proof.ok
      ? createDeviceInvitation(ports.network, { origin: entry.origin, token, proof: proof.value })
      : proof;
  });
  return code.ok
    ? { entry, status: 'pending', invitation: code.value }
    : failed(entry, code.reason);
}

function failed(entry: ServerEntry, reason: string): Invited {
  const status = statusOfError(reason);
  return status === 'failed' ? { entry, status, reason } : { entry, status };
}
