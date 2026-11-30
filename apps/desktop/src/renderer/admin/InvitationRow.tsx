// One usable invitation: its role, uses, expiry and creator, and a Revoke button that
// asks first, as deleting a channel does.

import type { Invitation } from '@partycast/protocol';
import { useState } from 'react';

import { formerName } from '../chat/names';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import type { Translate } from '../i18n/types';
import type { ServerState } from '../store/server-state';
import { Dialog } from '../ui/Dialog';
import { revokeInvitation } from './api';
import { FailureNote } from './Feedback';
import { adminRoleLabel } from './roles';
import type { TabProps } from './server';
import { useDateTime } from './useDateTime';
import { useRequest } from './useRequest';

interface RowProps extends TabProps {
  readonly invitation: Invitation;
  /** Called when a revoke has settled, either way, so the list can reload. */
  settled(): void;
}

export function InvitationRow({ server, invitation, settled }: RowProps) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const role = adminRoleLabel(t, invitation.role);
  return (
    <li className="admin-list__item">
      <InvitationSummary
        invitation={{ ...invitation, role }}
        state={server.state}
        revoke={() => setConfirming(true)}
      />
      {confirming ? (
        <RevokeDialog
          revoke={{ server, invitation, role }}
          on={{ close: () => setConfirming(false), settled }}
        />
      ) : null}
    </li>
  );
}

interface SummaryProps {
  /** The invitation, its role already named for the reader. */
  readonly invitation: Omit<Invitation, 'role'> & { readonly role: string };
  readonly state: ServerState;
  revoke(): void;
}

/** The role, the facts, and the Revoke button, named for the invitation it revokes. */
function InvitationSummary({ invitation, state, revoke }: SummaryProps) {
  const { t } = useI18n();
  const dateTime = useDateTime();
  const { role } = invitation;
  const label = t('admin.invitations.revokeLabel', { role, date: dateTime(invitation.createdAt) });
  return (
    <div className="admin-list__row">
      <span className="admin-list__name">{role}</span>
      <span className="admin-list__meta">{invitationFacts(t, state, invitation, dateTime)}</span>
      <button
        type="button"
        className="button button--small button--danger admin-list__revoke"
        aria-label={label}
        onClick={revoke}
      >
        {t('admin.invitations.revoke')}
      </button>
    </div>
  );
}

interface RevokeProps {
  readonly revoke: TabProps & { readonly invitation: Invitation; readonly role: string };
  readonly on: { close(): void; settled(): void };
}

/** Asks before revoking; Cancel has focus first. A refusal stays shown, with the reason. */
function RevokeDialog({ revoke: { server, invitation, role }, on }: RevokeProps) {
  const { t } = useI18n();
  const request = useRequest();
  const title = t('admin.invitations.revokeTitle', { role });
  const done = () => {
    on.close();
    on.settled();
  };
  const confirm = () =>
    request.run(() => revokeInvitation(server.connection.rest, invitation.id), done, on.settled);
  const refused =
    request.failure &&
    t('admin.invitations.failed', { reason: failureMessage(t, request.failure) });
  return (
    <Dialog options={{ label: title, alert: true, close: on.close, className: 'confirm' }}>
      <h2 className="dialog__title">{title}</h2>
      <p>{t('admin.invitations.revokeBody')}</p>
      <FailureNote text={refused} />
      <RevokeButtons pending={request.pending} on={{ cancel: on.close, confirm }} />
    </Dialog>
  );
}

interface RevokeButtonsProps {
  readonly pending: boolean;
  readonly on: { cancel(): void; confirm(): void };
}

/** Cancel, which has focus first, and Revoke, disabled while the revoke is sent. */
function RevokeButtons({ pending, on }: RevokeButtonsProps) {
  const { t } = useI18n();
  return (
    <div className="button-row dialog__buttons">
      <button type="button" className="button button--quiet" data-autofocus onClick={on.cancel}>
        {t('admin.cancel')}
      </button>
      <button
        type="button"
        className="button button--danger"
        disabled={pending}
        onClick={on.confirm}
      >
        {t(pending ? 'admin.invitations.revoking' : 'admin.invitations.revoke')}
      </button>
    </div>
  );
}

/** Uses so far and allowed, when it expires, and who created it. */
function invitationFacts(
  t: Translate,
  state: ServerState,
  invitation: Pick<Invitation, 'uses' | 'maxUses' | 'expiresAt' | 'createdBy' | 'creatorNickname'>,
  dateTime: (seconds: number) => string,
): string {
  const { uses, maxUses, expiresAt, createdBy, creatorNickname } = invitation;
  return [
    maxUses === undefined
      ? t('admin.invitations.uses', { uses })
      : t('admin.invitations.usesOf', { uses, max: maxUses }),
    expiresAt === undefined
      ? t('admin.invitations.neverExpires')
      : t('admin.invitations.expires', { date: dateTime(expiresAt) }),
    createdBy === undefined
      ? t('admin.invitations.createdByHost')
      : t('admin.invitations.createdBy', {
          name: formerName(t, state, createdBy, creatorNickname),
        }),
  ].join(' · ');
}
