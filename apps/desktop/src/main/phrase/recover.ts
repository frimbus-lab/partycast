// Recovering on a new device (ADR 0033, joining §7): the person types the twelve words
// and the address or an invitation link of one server they were on, in the secure
// window. The main process recovers there, opens the snapshot that server returns with the
// recovery box key, and recovers on every server it lists, pinning each from the snapshot,
// which only the phrase's devices could have sealed. "Sign out my other devices" is on by
// default. Each server's outcome is shown; one that did not answer is asked again while the
// window is open. Then a new phrase is offered at once, which replaces the used one on
// each server (`newCommitment`), because the used recovery key is now known to those
// servers. The secret is erased as soon as the last signature is made.

import {
  deriveRecoveryBoxKey,
  isFingerprint,
  isOrigin,
  openSnapshot,
  type RecoverySnapshot,
} from '@partycast/identity';

import type { EnterProblem } from '../../shared/phrase-window';
import type { FlowOutcome, PhraseProgress, RecoverOutcome } from '../../shared/recovery-phrase';
import type { Result } from '../../shared/servers';
import { TRANSIENT } from '../devices/delivery';
import type { Pin } from '../servers/sign-in';
import type { PinAddress } from './address';
import { type OfferPorts, offerNewPhrase, type RecoveredServer } from './recover-offer';
import { PhraseSecret } from './secret';
import { readWords } from './steps';

/** Recovers on one server, saving it; resolves its name and the snapshot it returned. */
export type RecoverOn = (
  pin: Pin,
  call: { readonly secret: PhraseSecret; readonly signOut: boolean },
) => Promise<Result<{ readonly name: string; readonly snapshot?: string }>>;

export interface RecoverPorts extends OfferPorts {
  readonly pinAddress: PinAddress;
  readonly recoverOn: RecoverOn;
  readonly progress: (progress: PhraseProgress) => void;
}

/** Longer community names from a snapshot are cut. */
const MAX_NAME = 256;

/** One server to recover on, and how it went so far. */
interface Target {
  readonly pin: Pin;
  name: string;
  outcome: RecoverOutcome | undefined;
}

export async function recoverPhrase(ports: RecoverPorts): Promise<FlowOutcome> {
  const start = await askPhrase(ports);
  if (!start) {
    return 'cancelled';
  }
  const { secret, pin, signOut } = start;
  try {
    const recovered = await recoverEverywhere(ports, { secret, pin, signOut });
    return await (recovered.length > 0 ? offerNewPhrase(ports, secret, recovered) : 'done');
  } finally {
    secret.erase();
  }
}

/** The words and the server, once the words decode and the server is pinned. */
async function askPhrase(ports: RecoverPorts) {
  let problem: EnterProblem | null = null;
  for (;;) {
    const reply = await ports.screens.show({ screen: 'enter', purpose: 'recover', problem });
    if (reply.action !== 'recover') {
      return undefined;
    }
    const secret = readWords(reply.words);
    if (!(secret instanceof PhraseSecret)) {
      problem = secret;
      continue;
    }
    const pin = await pinFor(ports, secret, reply.address);
    if (pin.ok) {
      return { secret, pin: pin.value, signOut: reply.signOut };
    }
    problem = addressProblem(pin.reason);
  }
}

/** The pin for what was typed; the secret is erased when there is none, or reaching throws. */
async function pinFor(ports: RecoverPorts, secret: PhraseSecret, address: string) {
  try {
    const pin = await ports.pinAddress(address);
    if (!pin.ok) {
      secret.erase();
    }
    return pin;
  } catch (error) {
    secret.erase();
    throw error;
  }
}

function addressProblem(reason: string): EnterProblem {
  if (reason === 'invalid_address') {
    return { kind: 'address' };
  }
  if (reason === 'cancelled') {
    return { kind: 'server', reason: 'declined' };
  }
  return { kind: 'server', reason: reason === 'pin_conflict' ? 'pinConflict' : 'unreachable' };
}

/** Recovers on the first server, then on every server of its snapshot, until done. */
async function recoverEverywhere(
  ports: RecoverPorts,
  start: { secret: PhraseSecret; pin: Pin; signOut: boolean },
): Promise<RecoveredServer[]> {
  const targets: Target[] = [
    { pin: start.pin, name: hostOf(start.pin.origin), outcome: undefined },
  ];
  for (;;) {
    // The list grows as snapshots name more servers; each is tried in the same round.
    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index] as Target;
      if (target.outcome === undefined || target.outcome === 'unreachable') {
        for (const listed of (await recoverOne(ports, target, start))?.servers ?? []) {
          addTarget(targets, listed);
        }
      }
    }
    const servers = targets.map(({ name, outcome }) => ({ name, outcome: outcome ?? 'failed' }));
    ports.progress({ flow: 'recover', stage: 'recovered', servers });
    const retry = targets.some((t) => t.outcome === 'unreachable');
    if ((await ports.screens.show({ screen: 'recovered', servers, retry })).action !== 'retry') {
      return targets.flatMap((t) =>
        t.outcome === 'recovered' ? [{ pin: t.pin, name: t.name }] : [],
      );
    }
  }
}

async function recoverOne(
  ports: RecoverPorts,
  target: Target,
  start: { secret: PhraseSecret; signOut: boolean },
): Promise<RecoverySnapshot | undefined> {
  const result = await ports.recoverOn(target.pin, start);
  target.outcome = recoverOutcome(result);
  if (!result.ok) {
    return undefined;
  }
  target.name = result.value.name;
  const wire = result.value.snapshot;
  return wire === undefined ? undefined : open(start.secret, target.pin.fingerprint, wire);
}

/** The snapshot sealed to the phrase's box key, whose private key is erased at once. */
function open(secret: PhraseSecret, fingerprint: string, wire: string) {
  const boxKey = secret.use(deriveRecoveryBoxKey);
  try {
    return openSnapshot(boxKey, fingerprint, wire);
  } finally {
    boxKey.fill(0);
  }
}

/**
 * A server the snapshot lists, unless it is listed already, by origin. The snapshot was
 * sealed by one of the person's devices, but its entries are still checked as a pin is.
 */
function addTarget(targets: Target[], server: unknown): void {
  const { origin, fingerprint, name } = (server ?? {}) as Record<string, unknown>;
  const valid =
    typeof origin === 'string' &&
    isOrigin(origin) &&
    typeof fingerprint === 'string' &&
    isFingerprint(fingerprint) &&
    typeof name === 'string';
  if (valid && !targets.some((t) => t.pin.origin === origin)) {
    targets.push({
      pin: { origin, fingerprint },
      name: name.slice(0, MAX_NAME),
      outcome: undefined,
    });
  }
}

export function recoverOutcome(result: Result<unknown>): RecoverOutcome {
  if (result.ok) {
    return 'recovered';
  }
  const outcomes: Readonly<Record<string, RecoverOutcome>> = {
    authentication_failed: 'notMember',
    key_in_use: 'keyInUse',
    banned: 'banned',
    feature_disabled: 'tooOld',
    incompatible: 'tooOld',
    pin_conflict: 'pinConflict',
    fingerprint_mismatch: 'pinConflict',
  };
  return outcomes[result.reason] ?? (TRANSIENT.has(result.reason) ? 'unreachable' : 'failed');
}

function hostOf(origin: string): string {
  return URL.parse(origin)?.host ?? origin;
}
