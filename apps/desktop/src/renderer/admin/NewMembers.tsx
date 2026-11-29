// The new members waiting for approval (ADR 0024), at the top of the members tab: Approve
// makes one a member, who then sees every channel; Kick and Ban are there too. The list
// is the store's, so an approval by anyone moves the person down at once.

import type { Member } from '@partycast/protocol';
import { UserCheck } from 'lucide-react';

import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Avatar } from '../shell/Avatar';
import { presenceOf } from '../store/server-state';
import { Icon } from '../ui/Icon';
import { changeRole } from './api';
import { FailureNote } from './Feedback';
import { MemberRemoval } from './MemberRemoval';
import { canApprove } from './roles';
import type { AdminServer, TabProps } from './server';
import { useRequest } from './useRequest';

export function NewMembers({ server, members }: TabProps & { members: readonly Member[] }) {
  const { t } = useI18n();
  if (members.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="new-members-title">
      <h3 id="new-members-title" className="admin-heading">
        {t('admin.members.waiting')}
      </h3>
      <ul className="admin-list">
        {members.map((member) => (
          <NewMemberRow key={member.id} server={server} member={member} />
        ))}
      </ul>
    </section>
  );
}

function NewMemberRow({ server, member }: { server: AdminServer; member: Member }) {
  const { t } = useI18n();
  const request = useRequest();
  const name = member.nickname;
  const approve = () =>
    request.run(
      () => changeRole(server.connection.rest, member.id, 'member'),
      () => undefined,
    );
  const refused =
    request.failure &&
    t('admin.members.approveFailed', { name, reason: failureMessage(t, request.failure) });
  return (
    <li className="admin-list__item">
      <div className="admin-list__row">
        <Avatar
          name={name}
          presence={presenceOf(server.state, member.id)}
          picture={member.avatar}
        />
        <span className="admin-list__name">{name}</span>
        {canApprove(server.state.me, member) ? (
          <button
            type="button"
            className="button button--small button--primary"
            aria-label={t('admin.members.approveLabel', { name })}
            disabled={request.pending}
            onClick={approve}
          >
            <Icon icon={UserCheck} size="sm" />
            {t('admin.members.approve')}
          </button>
        ) : null}
      </div>
      <FailureNote text={refused} />
      <MemberRemoval server={server} member={member} />
    </li>
  );
}
