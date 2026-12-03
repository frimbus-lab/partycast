// After a recovery (ADR 0033): the servers used now know the recovery key, and colluding
// servers could link the person through it, so a new phrase is offered at once. It
// replaces the used one immediately on each server recovered, because the person holds
// the used one, and siblings get a proof by it (identity §16.1). Declining keeps the used
// phrase, which this device trusts from then on.

import { type RecoveryPublicKeys, signRecoveryChange } from '@partycast/identity';

import type { Outcome } from '../../shared/phrase-window';
import type { CommitOutcome, FlowOutcome, PhraseProgress } from '../../shared/recovery-phrase';
import type { RecoveryKeys } from '../devices/directory-file';
import type { Pin } from '../servers/sign-in';
import type { PhraseSecret } from './secret';
import { type PhraseScreens, type RandomInt, writeDown } from './steps';
import type { RecoveryTrust } from './trust';

export interface RecoveredServer {
  readonly pin: Pin;
  readonly name: string;
}

export interface OfferPorts {
  readonly screens: PhraseScreens;
  readonly randomInt: RandomInt;
  readonly newSecret: () => PhraseSecret;
  readonly trust: Pick<RecoveryTrust, 'adoptOwn'>;
  /** Replaces `current` with `next` at once on the servers just recovered. */
  readonly replaceOn: (
    current: PhraseSecret,
    next: RecoveryPublicKeys,
    servers: readonly RecoveredServer[],
  ) => Promise<Outcome<CommitOutcome>[]>;
  readonly announce: (keys: RecoveryKeys | null, proof?: string) => Promise<void>;
  readonly progress: (progress: PhraseProgress) => void;
}

export async function offerNewPhrase(
  ports: OfferPorts,
  used: PhraseSecret,
  recovered: readonly RecoveredServer[],
): Promise<FlowOutcome> {
  const usedKeys = used.publicKeys();
  const next = (await ports.screens.show({ screen: 'offerNew' })).action === 'continue';
  const keys = next ? await writeNew(ports) : undefined;
  if (!keys) {
    used.erase();
    await ports.trust.adoptOwn(usedKeys);
    await ports.announce(usedKeys);
    return 'done';
  }
  ports.screens.display({ screen: 'working' });
  const outcomes = await ports.replaceOn(used, keys, recovered);
  const proof = used.use((entropy) => signRecoveryChange(entropy, keys));
  used.erase();
  await ports.trust.adoptOwn(keys);
  await ports.announce(keys, proof);
  ports.progress({ flow: 'recover', stage: 'committed', servers: outcomes });
  await ports.screens.show({ screen: 'done', servers: outcomes, replaced: true });
  return 'done';
}

async function writeNew(ports: OfferPorts): Promise<RecoveryPublicKeys | undefined> {
  const secret = ports.newSecret();
  try {
    return (await writeDown(ports.screens, secret, ports.randomInt))
      ? secret.publicKeys()
      : undefined;
  } finally {
    secret.erase();
  }
}
