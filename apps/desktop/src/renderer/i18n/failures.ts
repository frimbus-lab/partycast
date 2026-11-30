// Plain-language messages for every failure the main process, the REST API or the
// realtime connection can report. The key set is checked at compile time.

import type { ServerFailure } from '../../shared/servers';
import { en } from './en';
import type { MessageKey, Translate } from './types';

/** Realtime closures the user has to act on (docs/spec/realtime.md §3). */
export type RealtimeFailure = 'too_many_connections' | 'protocol' | 'kicked' | 'left';

/** Every failure the renderer shows. */
export type Failure = ServerFailure | { readonly reason: RealtimeFailure };

export type FailureReason = Failure['reason'];

type SimpleReason = Exclude<FailureReason, 'incompatible'>;

/** Fails to compile if a reason has no message under `failure.`. */
type Assert<T extends true> = T;
export type EveryReasonTranslated = Assert<
  `failure.${SimpleReason}` extends MessageKey ? true : false
>;

/** The message for `failure`. Unknown reasons, from a newer main process, read as `internal`. */
export function failureMessage(t: Translate, failure: Failure): string {
  if (failure.reason === 'incompatible') {
    return failure.update === 'app'
      ? t('failure.incompatibleApp')
      : t('failure.incompatibleServer');
  }
  const reason = Object.hasOwn(en.failure, failure.reason) ? failure.reason : 'internal';
  return t(`failure.${reason as SimpleReason}`);
}
