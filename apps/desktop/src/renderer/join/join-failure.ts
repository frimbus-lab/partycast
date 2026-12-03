// Why a join failed, in plain words (joining.md §2 to §4): a wrong server password, a
// server busy checking passwords or limiting joins from this network, with how long to
// wait when the server said, and a server reached by address that takes no requests.

import type { ServerFailure } from '../../shared/servers';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';

/** How a join gets in: an invitation link, or a server reached by its address. */
export type JoinWay =
  | { readonly kind: 'invitation'; readonly link: string }
  | {
      readonly kind: 'address';
      readonly origin: string;
      readonly name: string;
      /** Whether it takes the server password, and requests with a nickname alone. */
      readonly password: boolean;
      readonly request: boolean;
    };

export function joinFailureMessage(t: Translate, failure: ServerFailure, way: JoinWay): string {
  const wait = 'retryAfter' in failure ? failure.retryAfter : undefined;
  switch (failure.reason) {
    case 'password_incorrect':
      return t('joinAddress.passwordWrong');
    case 'busy':
      return wait === undefined
        ? failureMessage(t, failure)
        : t('joinAddress.busy', { time: waitText(t, wait) });
    case 'rate_limited':
      return wait === undefined
        ? failureMessage(t, failure)
        : t('joinAddress.limited', { time: waitText(t, wait) });
    case 'invitation_invalid':
      return way.kind === 'address'
        ? t('joinAddress.needsInvitation', { community: way.name })
        : failureMessage(t, failure);
    default:
      return failureMessage(t, failure);
  }
}

/** `seconds` as the largest whole unit that does not round down to nothing. */
export function waitText(t: Translate, seconds: number): string {
  if (seconds < 90) {
    return t('joinAddress.seconds', { count: Math.max(1, Math.ceil(seconds)) });
  }
  if (seconds < 90 * 60) {
    return t('joinAddress.minutes', { count: Math.ceil(seconds / 60) });
  }
  return t('joinAddress.hours', { count: Math.ceil(seconds / 3600) });
}
