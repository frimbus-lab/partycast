// Renaming and revoking one device on one server, on the main process's own session,
// with a step-up proof from a grant the person gave; and what each answer means.

import type { Result, ServerFailure } from '../../shared/servers';
import type { Delivery } from '../retry-queue';
import type { ServerNetwork } from '../servers/network';
import type { Pin } from '../servers/sign-in';
import type { PendingRevocation } from './queue-file';
import type { DeviceSessions } from './sessions';
import type { StepUpGrant } from './step-up';
import { renameDevice, revokeDevice } from './wire';

/** What delivering needs: the network, and sessions to call it on. */
export interface DeliveryPorts {
  readonly network: ServerNetwork;
  readonly sessions: Pick<DeviceSessions, 'run'>;
}

/** A device's key on one server. */
export interface KeyOnServer {
  readonly pin: Pin;
  readonly keyId: number;
}

/** Failures that may pass by themselves, so a revocation waits in the queue for them. */
export const TRANSIENT: ReadonlySet<string> = new Set([
  'unreachable',
  'server_down',
  'not_partycast',
  'unexpected',
  'busy',
  'rate_limited',
  'internal',
]);

/** What a revocation came to on one server. */
export type RevokeOutcome =
  | { readonly outcome: 'done' | 'pending' | 'lastDevice' }
  | { readonly outcome: 'failed'; readonly reason: ServerFailure['reason'] };

export function revokeOn(
  ports: DeliveryPorts,
  { pin, keyId }: KeyOnServer,
  grant: StepUpGrant,
): Promise<Result<null>> {
  return ports.sessions.run(pin, async (session) => {
    const target = { ...pin, serverKey: session.serverKey };
    const proof = await grant.proof(target, { action: 'revokeDevice', keyId });
    if (!proof.ok) {
      return proof;
    }
    const call = { origin: pin.origin, token: session.token, keyId, proof: proof.value };
    return revokeDevice(ports.network, call);
  });
}

export function renameOn(
  ports: DeliveryPorts,
  { pin, keyId }: KeyOnServer,
  request: { readonly label: string; readonly grant: StepUpGrant },
): Promise<Result<null>> {
  const { label, grant } = request;
  return ports.sessions.run(pin, async (session) => {
    const target = { ...pin, serverKey: session.serverKey };
    const proof = await grant.proof(target, { action: 'renameDevice', keyId, label });
    if (!proof.ok) {
      return proof;
    }
    const call = { origin: pin.origin, token: session.token, keyId, label, proof: proof.value };
    return renameDevice(ports.network, call);
  });
}

/**
 * A revocation's answer: a device already gone (`not_found`), or this device already
 * revoked (`device_revoked` at sign-in), is done too; a passing failure is pending.
 */
export function revokeOutcome(result: Result<null>, self: boolean): RevokeOutcome {
  if (result.ok || result.reason === 'not_found' || (self && result.reason === 'device_revoked')) {
    return { outcome: 'done' };
  }
  if (result.reason === 'last_device') {
    return { outcome: 'lastDevice' };
  }
  return TRANSIENT.has(result.reason)
    ? { outcome: 'pending' }
    : { outcome: 'failed', reason: result.reason };
}

/** Delivers a queued revocation, which the person confirmed when it was first tried. */
export async function deliverQueued(
  ports: DeliveryPorts,
  revocation: PendingRevocation,
  grant: StepUpGrant,
): Promise<Delivery> {
  const result = await revokeOn(ports, { pin: revocation, keyId: revocation.keyId }, grant);
  const { outcome } = revokeOutcome(result, revocation.self);
  if (outcome === 'failed' || outcome === 'lastDevice') {
    console.warn(`A queued revocation on ${revocation.origin} cannot be delivered: ${outcome}`);
  }
  return outcome === 'done' ? 'done' : outcome === 'pending' ? 'retry' : 'drop';
}
