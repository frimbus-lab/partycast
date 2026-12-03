// The comparison of identity §15.2: both devices show the same six digits, and each
// person confirms in a native dialog from the main process that they match. The renderer
// never answers it. No answer within 2 minutes, a "no", or the relay ending first ends the
// pairing, and the dialog is closed when it is no longer the question.

import { PairingEnded, type RelayClient, type Timers } from './relay';

/** Identity §15.2: an unanswered comparison ends the pairing after 2 minutes. */
export const COMPARISON_TIMEOUT_MS = 2 * 60 * 1000;

export interface ComparisonQuestion {
  /** `host`: this device links another; `guest`: this device is being linked. */
  readonly role: 'host' | 'guest';
  /** The six digits, as "048 213". */
  readonly digits: string;
  /** The relay's community name. */
  readonly relay: string;
}

/** Asks in a native dialog; resolves whether the person confirmed. Aborting closes it. */
export type ConfirmComparison = (
  question: ComparisonQuestion,
  signal: AbortSignal,
) => Promise<boolean>;

type Answer = 'match' | 'declined' | 'timedOut' | { readonly ended: PairingEnded['reason'] };

/** Resolves once the person confirmed the digits; throws `PairingEnded` otherwise. */
export async function compareDigits(options: {
  readonly confirm: ConfirmComparison;
  readonly relay: RelayClient;
  readonly timers: Timers;
  readonly question: ComparisonQuestion;
}): Promise<void> {
  const { confirm, relay, timers, question } = options;
  const dialog = new AbortController();
  let timer: unknown;
  const answers: Promise<Answer>[] = [
    confirm(question, dialog.signal).then(
      (yes): Answer => (yes ? 'match' : 'declined'),
      (): Answer => 'declined',
    ),
    new Promise((resolve) => {
      timer = timers.setTimeout(() => resolve('timedOut'), COMPARISON_TIMEOUT_MS);
    }),
    relay.ended.then((reason): Answer => ({ ended: reason })),
  ];
  const answer = await Promise.race(answers);
  timers.clearTimeout(timer);
  dialog.abort();
  if (answer === 'match') {
    return;
  }
  relay.close();
  throw new PairingEnded(typeof answer === 'string' ? answer : answer.ended);
}
