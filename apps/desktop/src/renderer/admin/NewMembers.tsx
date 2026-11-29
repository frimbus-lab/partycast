// The new members waiting for approval (ADR 0024), at the top of the members tab: Approve
// makes one a member, who then sees every channel; Kick and Ban are there too. The list
// is the store's, so an approval by anyone moves the person down at once.

import type { Member } from '@partycast/protocol';
import { UserCheck } from 'lucide-react';
import { useId } from 'react';

import { useI18n } from '../i18n/context';
import { Avatar } from '../shell/Avatar';
import { presenceOf } from '../store/server-state';
import { Icon } from '../ui/Icon';
import { FailureNote } from './Feedback';
import { MemberRemoval } from './MemberRemoval';
import { canApprove } from './roles';
import type { AdminServer, TabProps } from './server';
import { useApproval } from './useApproval';

export function NewMembers({ server, members }: TabProps & { members: readonly Member[] }) {
  const { t } = useI18n();
  const titleId = useId();
  if (members.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="admin-heading">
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

interface RowProps {
  readonly server: AdminServer;
  readonly member: Member;
}

function NewMemberRow({ server, member }: RowProps) {
  const approval = useApproval(server, member);
  return (
    <li className="admin-list__item">
      <div className="admin-list__row">
        <Avatar
          name={member.nickname}
          presence={presenceOf(server.state, member.id)}
          picture={member.avatar}
        />
        <span className="admin-list__name">{member.nickname}</span>
        {canApprove(server.state.me, member) ? (
          <ApproveButton name={member.nickname} approval={approval} />
        ) : null}
      </div>
      <FailureNote text={approval.refused} />
      <MemberRemoval server={server} member={member} />
    </li>
  );
}

interface ApproveButtonProps {
  readonly name: string;
  readonly approval: ReturnType<typeof useApproval>;
}

function ApproveButton({ name, approval }: ApproveButtonProps) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="button button--small button--primary"
      aria-label={t('admin.members.approveLabel', { name })}
      disabled={approval.pending}
      onClick={approval.approve}
    >
      <Icon icon={UserCheck} size="sm" />
      {t('admin.members.approve')}
    </button>
  );
}
