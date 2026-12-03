// Replacing the phrase at once on servers, with the current phrase in hand (joining §7):
// on each, this device recovers with the current phrase, keeping its other devices, and
// sends the new phrase's commitment, which the server puts in effect in the same
// transaction. A server that does not take it now, or whose phrase is not in effect yet,
// gets the new commitment the ordinary way, which waits seven days, or from the queue.

import type { RecoveryPublicKeys } from '@partycast/identity';

import type { Outcome } from '../../shared/phrase-window';
import type { CommitOutcome } from '../../shared/recovery-phrase';
import type { StepUpGrant } from '../devices/step-up';
import type { ServerNetwork } from '../servers/network';
import type { ServerEntry } from '../servers/registry';
import type { MemberSigner } from '../servers/sign-in';
import { recoverAt } from './recover-call';
import type { PhraseSecret } from './secret';
import type { PhraseServers } from './servers';

export interface ReplacePorts {
  readonly network: ServerNetwork;
  readonly sign: MemberSigner;
  readonly servers: Pick<PhraseServers, 'commitAll'>;
}

export async function replaceOnServers(
  ports: ReplacePorts,
  change: { readonly current: PhraseSecret; readonly next: RecoveryPublicKeys },
  entries: readonly ServerEntry[],
  grant: StepUpGrant,
): Promise<Outcome<CommitOutcome>[]> {
  const outcomes: Outcome<CommitOutcome>[] = [];
  const others: ServerEntry[] = [];
  for (const entry of entries) {
    const call = { pin: entry, serverKey: entry.key, signOut: false, ...change };
    const result = await recoverAt(ports.network, ports.sign, { ...call, secret: change.current });
    if (result.ok) {
      outcomes.push({ name: entry.name, outcome: 'set' });
    } else {
      others.push(entry);
    }
  }
  const waiting =
    others.length > 0 ? await ports.servers.commitAll(change.next, grant, others) : [];
  return [...outcomes, ...waiting];
}
