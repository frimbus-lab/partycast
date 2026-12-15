// Removing a member's recovery phrase, from Server settings → Members (chat.md §14, ADR
// 0033: "Admins may remove a member's phrase at once"). The question says what it means:
// the words stop working here, a pending change is cancelled, and the member may set a new
// phrase. The server answers alike whether or not there was a phrase, so neither the
// question nor the answer pretends to know.

import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Dialog, DialogTitle } from '../ui/Dialog';
import { FieldError } from '../ui/fields';
import { ConfirmButtons } from './ConfirmButtons';
import type { MemberTarget } from './MemberDevicesDialog';
import { removeMemberRecovery } from './member-api';

export interface MemberPhraseDialogProps {
  readonly target: MemberTarget;
  readonly on: { close(): void; removed(): void };
}

export function MemberPhraseDialog({ target, on }: MemberPhraseDialogProps) {
  const { t } = useI18n();
  const request = useRequest();
  const { server, member } = target;
  const name = member.nickname;
  const title = t('memberPhrase.title', { name });
  const confirm = () =>
    request.run(() => removeMemberRecovery(server.connection.rest, member.id), on.removed);
  const refused =
    request.failure &&
    t('memberPhrase.failed', { name, reason: failureMessage(t, request.failure) });
  return (
    <Dialog options={{ label: title, alert: true, close: on.close, className: 'confirm' }}>
      <DialogTitle>{title}</DialogTitle>
      <p>{t('memberPhrase.body', { name, community: server.connection.server.name })}</p>
      <p>{t('memberPhrase.after', { name })}</p>
      <p className="field-hint">{t('memberPhrase.unknown', { name })}</p>
      <FieldError text={refused} />
      <ConfirmButtons
        pending={request.pending}
        words={{ act: t('memberPhrase.remove'), acting: t('memberPhrase.removing') }}
        on={{ cancel: on.close, confirm }}
      />
    </Dialog>
  );
}
