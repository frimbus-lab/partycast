// Checking a phrase (ADR 0033, "Checking it later"; identity §14.5): the person types the
// words in the secure window, and the main process derives the recovery key and compares
// it with the public key this device trusts. Nothing is sent and nothing changes. A device
// that keeps no key says so before asking for any word.

import type { FlowOutcome } from '../../shared/recovery-phrase';
import { enterWords, type PhraseScreens } from './steps';
import type { RecoveryTrust } from './trust';

export interface CheckPorts {
  readonly screens: PhraseScreens;
  readonly trust: Pick<RecoveryTrust, 'trusted'>;
}

export async function checkPhrase(ports: CheckPorts): Promise<FlowOutcome> {
  const kept = ports.trust.trusted;
  if (!kept) {
    await ports.screens.show({ screen: 'checked', result: 'noRecoveryKey' });
    return 'done';
  }
  const typed = await enterWords(ports.screens, 'check');
  if (!typed) {
    return 'cancelled';
  }
  let matches: boolean;
  try {
    matches = typed.publicKeys().key === kept.key;
  } finally {
    typed.erase();
  }
  await ports.screens.show({ screen: 'checked', result: matches ? 'matches' : 'doesNotMatch' });
  return 'done';
}
