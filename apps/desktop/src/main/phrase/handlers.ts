// The recovery phrase API as the main window calls it over IPC (`shared/recovery-phrase.ts`).
// The renderer is untrusted: the only arguments are a suggestion and an origin, both
// checked, and every answer is a typed outcome or state with no secret in it.

import { isOrigin } from '@partycast/identity';

import {
  type ChangeOutcome,
  type FlowOutcome,
  isPhraseNudge,
  type PhraseStatus,
} from '../../shared/recovery-phrase';
import type { RecoveryPhraseService } from './service';

export interface PhraseHandlers {
  status(): Promise<PhraseStatus>;
  create(): Promise<FlowOutcome>;
  recover(): Promise<FlowOutcome>;
  check(): Promise<FlowOutcome>;
  remove(): Promise<ChangeOutcome>;
  confirmChange(): Promise<ChangeOutcome>;
  declineChange(): Promise<ChangeOutcome>;
  approve(): Promise<ChangeOutcome>;
  cancelPending(): Promise<ChangeOutcome>;
  dismissNudge(nudge: unknown): Promise<void>;
  updated(origin: unknown): Promise<void>;
}

export function phraseHandlers(service: RecoveryPhraseService): PhraseHandlers {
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
      if (typeof origin === 'string' && origin.length <= 2048 && isOrigin(origin)) {
        await service.updated(origin);
      }
    },
  };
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
