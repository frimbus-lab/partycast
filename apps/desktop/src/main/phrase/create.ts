// Making a phrase (ADR 0033): the main process makes the 128 bits, shows the words in the
// secure window, asks for three back, derives the public keys and erases the secret. One
// native confirmation, naming the servers, then registers the phrase on each; where one
// exists, a new phrase waits seven days, unless the person types the current one ("I have
// my current phrase"), which replaces it at once by recovering with it (joining §7,
// `newCommitment`, other devices kept). The device then trusts the new keys and tells its
// siblings, with a proof by the old phrase when it had it (identity §16.1).

import { type RecoveryPublicKeys, signRecoveryChange } from '@partycast/identity';

import type { Outcome } from '../../shared/phrase-window';
import type { CommitOutcome, FlowOutcome, PhraseProgress } from '../../shared/recovery-phrase';
import type { RecoveryKeys } from '../devices/directory-file';
import type { StepUpGrant, StepUpService } from '../devices/step-up';
import type { ServerEntry } from '../servers/registry';
import type { PhraseSecret } from './secret';
import type { PhraseServers } from './servers';
import { enterWords, type PhraseScreens, type RandomInt, writeDown } from './steps';
import type { PhraseQuestion } from './text';
import type { RecoveryTrust } from './trust';

export interface CreatePorts {
  readonly screens: PhraseScreens;
  readonly randomInt: RandomInt;
  readonly newSecret: () => PhraseSecret;
  readonly trust: Pick<RecoveryTrust, 'trusted' | 'adoptOwn'>;
  readonly servers: Pick<PhraseServers, 'supporting' | 'commitAll'>;
  readonly stepUp: Pick<StepUpService, 'authorize'>;
  /** Recovers with `current` on `entries`, sending `next`'s commitment (joining §7). */
  readonly replaceNow: (
    current: PhraseSecret,
    next: RecoveryPublicKeys,
    entries: readonly ServerEntry[],
    grant: StepUpGrant,
  ) => Promise<Outcome<CommitOutcome>[]>;
  /** Tells the siblings, with a proof by the old phrase when there is one. */
  readonly announce: (keys: RecoveryKeys | null, proof?: string) => Promise<void>;
  readonly progress: (progress: PhraseProgress) => void;
}

export async function createPhrase(ports: CreatePorts): Promise<FlowOutcome> {
  const replacing = ports.trust.trusted !== null;
  const intro = await ports.screens.show({ screen: 'intro', replacing });
  if (intro.action === 'current' && replacing) {
    return replaceWithCurrent(ports);
  }
  if (intro.action !== 'continue') {
    return 'cancelled';
  }
  const keys = await newKeys(ports);
  return keys ? commitNew(ports, keys, replacing) : 'cancelled';
}

/** A new phrase, written down and checked; its public keys once the secret is erased. */
async function newKeys(ports: CreatePorts): Promise<RecoveryPublicKeys | undefined> {
  const secret = ports.newSecret();
  try {
    return (await writeDown(ports.screens, secret, ports.randomInt))
      ? secret.publicKeys()
      : undefined;
  } finally {
    secret.erase();
  }
}

async function commitNew(
  ports: CreatePorts,
  keys: RecoveryPublicKeys,
  replacing: boolean,
): Promise<FlowOutcome> {
  const entries = await ports.servers.supporting();
  const grant = await authorize(ports, { kind: 'commit', replacing, servers: names(entries) });
  if (grant === null) {
    await ports.screens.show({ screen: 'abandoned' });
    return 'cancelled';
  }
  ports.screens.display({ screen: 'working' });
  const outcomes = grant ? await ports.servers.commitAll(keys, grant, entries) : [];
  return finish(ports, { keys, outcomes, replaced: false });
}

/** Replacing with the current phrase typed in: at once on every server that takes it. */
async function replaceWithCurrent(ports: CreatePorts): Promise<FlowOutcome> {
  const kept = ports.trust.trusted;
  const current = await enterWords(ports.screens, 'current', (typed) =>
    typed.publicKeys().key === kept?.key ? null : { kind: 'notCurrent' },
  );
  if (!current) {
    return 'cancelled';
  }
  try {
    const keys = await newKeys(ports);
    return keys ? await replaceNow(ports, current, keys) : 'cancelled';
  } finally {
    current.erase();
  }
}

async function replaceNow(
  ports: CreatePorts,
  current: PhraseSecret,
  keys: RecoveryPublicKeys,
): Promise<FlowOutcome> {
  const entries = await ports.servers.supporting();
  const grant = await authorize(ports, { kind: 'replaceNow', servers: names(entries) });
  if (grant === null) {
    await ports.screens.show({ screen: 'abandoned' });
    return 'cancelled';
  }
  ports.screens.display({ screen: 'working' });
  const outcomes = grant ? await ports.replaceNow(current, keys, entries, grant) : [];
  const proof = current.use((entropy) => signRecoveryChange(entropy, keys));
  current.erase();
  return finish(ports, { keys, outcomes, replaced: true, proof });
}

/**
 * The person's yes, as a grant: `null` when they decline, `undefined` when there is no
 * server to ask about, so the device only keeps the keys for servers it joins later.
 */
function authorize(ports: CreatePorts, question: PhraseQuestion) {
  if (question.kind !== 'remove' && 'servers' in question && question.servers.length === 0) {
    return Promise.resolve(undefined);
  }
  return ports.stepUp.authorize({ action: 'recoveryPhrase', question });
}

async function finish(
  ports: CreatePorts,
  made: {
    keys: RecoveryPublicKeys;
    outcomes: Outcome<CommitOutcome>[];
    replaced: boolean;
    proof?: string;
  },
): Promise<FlowOutcome> {
  const { keys, outcomes, replaced, proof } = made;
  await ports.trust.adoptOwn(keys);
  await ports.announce(keys, proof);
  ports.progress({ flow: 'create', stage: 'committed', servers: outcomes });
  await ports.screens.show({ screen: 'done', servers: outcomes, replaced });
  return 'done';
}

function names(entries: readonly ServerEntry[]): string[] {
  return entries.map((entry) => entry.name);
}
