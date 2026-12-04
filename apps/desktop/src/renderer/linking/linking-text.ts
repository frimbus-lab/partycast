// The words of a pairing (ADR 0030), on either device: how far it has come, why it ended,
// and where it stands on each server. The six digits themselves are only ever in the
// native dialogs the main process draws.

import type { LinkingState, LinkServerProgress } from '../../shared/device-linking';
import { type Failure, failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';

/** One sentence for the pairing's phase, from this device's side. */
export function phaseText(t: Translate, state: LinkingState): string {
  const host = state.role === 'host';
  const device = state.peer ?? t(host ? 'linking.newDevice' : 'linking.otherDevice');
  switch (state.phase) {
    case 'waiting':
      return t(host ? 'linking.waitingHost' : 'linking.waitingGuest');
    case 'comparing':
      return t('linking.comparing');
    case 'transferring':
      return host
        ? t('linking.transferringHost', { device })
        : t('linking.transferringGuest', { device });
    case 'enrolling':
      return host ? t('linking.enrollingHost', { device }) : t('linking.enrollingGuest');
    case 'done':
      return host ? t('linking.doneHost', { device }) : t('linking.doneGuest', { device });
    default:
      return t(`linking.end.${state.end ?? 'failed'}`);
  }
}

/** Whether the pairing is over, done or not. */
export const isOver = (state: LinkingState): boolean =>
  state.phase === 'done' || state.phase === 'ended';

/** Where the new device stands on one server. */
export function serverText(t: Translate, server: LinkServerProgress): string {
  if (server.status !== 'failed') {
    return t(`linking.server.${server.status}`);
  }
  // An error code from the server; failureMessage reads an unknown one as `internal`.
  const failure = { reason: server.reason ?? 'internal' } as Failure;
  return t('linking.server.failed', { reason: failureMessage(t, failure) });
}
