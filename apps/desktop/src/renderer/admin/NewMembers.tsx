// The new members waiting for approval (ADR 0024), at the top of the members section:
// Approve, a visible button, makes one a member, who then sees every channel; Kick and
// Ban are in the row's menu. The list is the store's, so an approval by anyone moves the
// person down at once.

import type { Member } from '@partycast/protocol';
import { UserCheck } from 'lucide-react';
import { useId } from 'react';

import { useI18n } from '../i18n/context';
import { Avatar } from '../shell/Avatar';
import { MemberActions } from '../shell/MemberActions';
import { presenceOf } from '../store/server-state';
import { Button } from '../ui/buttons';
import { FieldError } from '../ui/fields';
import { Icon } from '../ui/Icon';
import { selectedSection } from './MemberRemoval';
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
        <MemberActions server={server} member={member} options={{ focusAfter: selectedSection }} />
      </div>
      <FieldError text={approval.refused} />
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
    <Button
      variant="primary"
      small
      aria-label={t('admin.members.approveLabel', { name })}
      disabled={approval.pending}
      onClick={approval.approve}
    >
      <Icon icon={UserCheck} />
      {t('admin.members.approve')}
    </Button>
  );
}
