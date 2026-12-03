// The phrase on one server, on the main process's own session there (chat.md §14): read
// its state, register a commitment or remove the phrase with a step-up proof, approve a
// pending first phrase, cancel a pending change, and store a snapshot. A server that does
// not announce `recovery` is `unsupported`, asked nothing.

import { recoveryCommitment, type SnapshotServer, sealSnapshot } from '@partycast/identity';

import type { CommitOutcome } from '../../shared/recovery-phrase';
import type { Result } from '../../shared/servers';
import { TRANSIENT } from '../devices/delivery';
import type { RecoveryKeys } from '../devices/directory-file';
import type { Delivery } from '../devices/queue';
import type { DeviceSession, DeviceSessions } from '../devices/sessions';
import type { StepUpGrant } from '../devices/step-up';
import type { ServerNetwork } from '../servers/network';
import { success } from '../servers/result';
import type { Pin } from '../servers/sign-in';
import {
  approvePhrase,
  type Committed,
  cancelPending,
  changePhrase,
  getPhrase,
  type PhraseState,
  putSnapshot,
} from './wire';

export interface OnServerPorts {
  readonly network: ServerNetwork;
  readonly sessions: Pick<DeviceSessions, 'run'>;
}

type Unsupported = 'unsupported';

/** Runs `call` on a session of `pin`, unless the server does not take the phrase. */
function onPhrase<T>(
  ports: OnServerPorts,
  pin: Pin,
  call: (session: DeviceSession) => Promise<Result<T>>,
): Promise<Result<T | Unsupported>> {
  return ports.sessions.run<T | Unsupported>(pin, (session) =>
    session.recovery ? call(session) : Promise.resolve(success('unsupported' as const)),
  );
}

export function stateOn(ports: OnServerPorts, pin: Pin) {
  return onPhrase<PhraseState & { readonly role: DeviceSession['role'] }>(
    ports,
    pin,
    async (session) => {
      const state = await getPhrase(ports.network, { origin: pin.origin, token: session.token });
      return state.ok ? success({ ...state.value, role: session.role }) : state;
    },
  );
}

/** Registers `keys`' commitment on `pin`, or removes the phrase with `null`. */
export function commitOn(
  ports: OnServerPorts,
  pin: Pin,
  keys: RecoveryKeys | null,
  grant: StepUpGrant,
): Promise<Result<Committed | Unsupported>> {
  return onPhrase(ports, pin, async (session) => {
    const commitment = keys && recoveryCommitment(pin.fingerprint, keys.key);
    const target = { ...pin, serverKey: session.serverKey };
    const proof = await grant.proof(target, { action: 'recovery', commitment });
    if (!proof.ok) {
      return proof;
    }
    const call = { origin: pin.origin, token: session.token, commitment, proof: proof.value };
    return changePhrase(ports.network, call);
  });
}

/**
 * Approves the first phrase pending on `pin`, with a proof whose subject is the commitment
 * this device computes from `keys`, never one read from the server (chat.md §14).
 */
export function approveOn(ports: OnServerPorts, pin: Pin, keys: RecoveryKeys, grant: StepUpGrant) {
  return onPhrase(ports, pin, async (session) => {
    const commitment = recoveryCommitment(pin.fingerprint, keys.key);
    const target = { ...pin, serverKey: session.serverKey };
    const proof = await grant.proof(target, { action: 'approveRecovery', commitment });
    if (!proof.ok) {
      return proof;
    }
    const call = { origin: pin.origin, token: session.token, proof: proof.value };
    return approvePhrase(ports.network, call);
  });
}

export function cancelOn(ports: OnServerPorts, pin: Pin) {
  return onPhrase(ports, pin, (session) =>
    cancelPending(ports.network, { origin: pin.origin, token: session.token }),
  );
}

/** Seals the list of `servers` to `keys` for `pin` and stores it there. */
export function snapshotOn(
  ports: OnServerPorts,
  pin: Pin,
  sealed: {
    readonly keys: RecoveryKeys;
    readonly servers: readonly SnapshotServer[];
    readonly at: number;
  },
) {
  return onPhrase(ports, pin, (session) => {
    const { keys, servers, at } = sealed;
    const snapshot = sealSnapshot(keys.boxKey, pin.fingerprint, { v: 1, writtenAt: at, servers });
    return putSnapshot(ports.network, {
      origin: pin.origin,
      token: session.token,
      sealed: snapshot,
    });
  });
}

/** What a commitment's answer means for the person, and for the queue. */
export function commitOutcome(result: Result<Committed | Unsupported>): CommitOutcome {
  if (result.ok) {
    return result.value;
  }
  return isTransient(result) ? 'queued' : 'failed';
}

/** What an answer means for a task in the queue. */
export function deliveryOf(result: Result<unknown>): Delivery {
  if (result.ok) {
    return 'done';
  }
  return isTransient(result) ? 'retry' : 'drop';
}

export function isTransient(result: Result<unknown>): boolean {
  return !result.ok && TRANSIENT.has(result.reason);
}
