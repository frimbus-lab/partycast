// Why a recovery link could not be used, in plain words (joining §3, §5). Every refusal
// of a code reads the same, as the server answers it the same: used, expired, revoked or
// made by someone who may no longer make one.

import type { RecoveryPreview } from '../../shared/recovery';
import type { ServerFailure } from '../../shared/servers';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';

/** A refusal that ends the recovery: the link or this device cannot be used as they are. */
export interface Refusal {
  readonly text: string;
  /** This device has another membership there, which it may leave first (ADR 0029). */
  readonly leave: boolean;
  /** Checking again may help: the server could not be reached, or answered oddly. */
  readonly retry: boolean;
}

/** Failures the form shows beside the button; the rest end the recovery. */
const PASSING: ReadonlySet<string> = new Set([
  'unreachable',
  'server_down',
  'rate_limited',
  'busy',
  'unexpected',
  'internal',
  'authentication_failed',
  'proof_invalid',
  'not_partycast',
]);

/** Whether the form may try again after `failure`, which it shows beside its button. */
export function isPassing(failure: ServerFailure): boolean {
  return PASSING.has(failure.reason);
}

/** What the screen says about `failure`; `preview` names the community, once it is known. */
export function refusal(
  t: Translate,
  failure: ServerFailure,
  preview?: Pick<RecoveryPreview, 'name' | 'origin' | 'joined'>,
): Refusal {
  const community = preview?.name ?? '';
  const ended = (text: string) => ({ text, leave: false, retry: false });
  switch (failure.reason) {
    case 'invalid_link':
      return ended(t('recover.invalidLink'));
    case 'invitation_invalid':
      return ended(t('recover.unusable', { community }));
    case 'banned':
      return ended(t('recover.banned', { community }));
    case 'feature_disabled':
      return ended(t('recover.unsupported', { community }));
    case 'fingerprint_mismatch':
      return ended(t('recover.mismatch'));
    case 'pin_conflict':
      return ended(t('recover.pinConflict', { origin: preview?.origin ?? '' }));
    case 'key_in_use':
      return keyInUse(t, community, preview?.joined === true);
    default:
      return { text: failureMessage(t, failure), leave: false, retry: isPassing(failure) };
  }
}

function keyInUse(t: Translate, community: string, joined: boolean): Refusal {
  const advice = joined ? t('recover.keyInUseLeave') : t('recover.keyInUseOther');
  return { text: `${t('recover.keyInUse', { community })} ${advice}`, leave: joined, retry: false };
}

/** Whether `link`, as pasted, has the shape of a recovery link: an origin, then `/r/`. */
export function looksLikeRecoveryLink(link: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*\/r\//i.test(link);
}
