// "Create a recovery link" for a member, from Server settings → Members (ADR 0034). The
// dialog is the control against a persuasive stranger: it shows when the member's devices
// were last active, warns when one was online lately, and asks the admin to confirm the
// person outside PartyCast, naming what is at stake. The link is shown once, copied by the
// main process, and lives only in this dialog's state: closing it forgets the link.

import type { Member } from '@partycast/protocol';
import { useState } from 'react';

import { useI18n } from '../i18n/context';
import { Dialog, DialogTitle } from '../ui/Dialog';
import { RecoveryLinkCreated } from './RecoveryLinkCreated';
import { RecoveryLinkForm } from './RecoveryLinkForm';
import type { CreatedRecoveryLink } from './recovery-api';
import type { AdminServer } from './server';

export interface RecoveryLinkDialogProps {
  readonly target: { readonly server: AdminServer; readonly member: Member };
  readonly on: {
    close(): void;
    /** A link was made, which revoked the member's earlier one: the list changed. */
    created(): void;
  };
}

export function RecoveryLinkDialog({ target, on }: RecoveryLinkDialogProps) {
  const { t } = useI18n();
  const [created, setCreated] = useState<CreatedRecoveryLink>();
  // A request in flight makes a link whatever happens, so it must be shown.
  const [busy, setBusy] = useState(false);
  const name = target.member.nickname;
  const title = t('recoveryLinks.title', { name });
  const close = () => (busy ? undefined : on.close());
  const done = (link: CreatedRecoveryLink) => {
    setBusy(false);
    setCreated(link);
    on.created();
  };
  return (
    <Dialog options={{ label: title, close, className: 'recovery-dialog' }}>
      <DialogTitle>{title}</DialogTitle>
      {created ? (
        <RecoveryLinkCreated
          target={{ origin: target.server.connection.server.origin, name }}
          created={created}
          done={on.close}
        />
      ) : (
        <RecoveryLinkForm target={target} on={{ created: done, busy: setBusy, cancel: on.close }} />
      )}
    </Dialog>
  );
}
