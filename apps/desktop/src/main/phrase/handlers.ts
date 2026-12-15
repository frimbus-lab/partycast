// The recovery phrase API as the main window calls it over IPC (`shared/recovery-phrase.ts`).
// The renderer is untrusted: the only arguments are a suggestion and an origin, both
// checked, and every answer is a typed outcome or state with no secret in it.

import type { HandlersOf } from '../../shared/bridge-contract';
import { isPhraseNudge, type recoveryPhraseContract } from '../../shared/recovery-phrase';
import { isOriginText } from '../ipc-args';
import type { RecoveryPhraseService } from './service';

export type PhraseHandlers = ReturnType<typeof phraseHandlers>;

export function phraseHandlers(service: RecoveryPhraseService) {
  return {
    status: () => service.status(),
    create: () => settle(service.run('create'), 'cancelled'),
    recover: () => settle(service.run('recover'), 'cancelled'),
    check: () => settle(service.run('check'), 'cancelled'),
    remove: () => settle(service.remove(), 'cancelled'),
    confirmChange: () => settle(service.confirmChange(), 'cancelled'),
    declineChange: () => settle(service.declineChange(), 'nothing'),
    approve: () => settle(service.approve(), 'cancelled'),
    cancelPending: () => settle(service.cancelPending(), 'cancelled'),
    dismissNudge: async (nudge) => {
      if (isPhraseNudge(nudge)) {
        await service.dismissNudge(nudge);
      }
    },
    updated: async (origin) => {
      if (isOriginText(origin)) {
        await service.updated(origin);
      }
    },
  } satisfies HandlersOf<typeof recoveryPhraseContract>;
}

/**
 * A failure is logged by name alone, never its message, which could quote what a flow
 * held, and the renderer gets an ordinary outcome.
 */
async function settle<T>(outcome: Promise<T>, fallback: T): Promise<T> {
  try {
    return await outcome;
  } catch (error) {
    console.error(
      `A recovery phrase request failed (${error instanceof Error ? error.name : 'Error'})`,
    );
    return fallback;
  }
}
