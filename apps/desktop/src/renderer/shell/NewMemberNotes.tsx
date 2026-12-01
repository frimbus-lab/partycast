// Notes about new members in a server's sidebar (ADR 0024). A new member is told why
// they see only the welcome channel, or none. Moderators and above are told when people
// wait for approval, with a way to review them in the server settings.

import type { Administration } from '../admin/menu-entries';
import { canSkipApproval } from '../admin/roles';
import type { AdminServer } from '../admin/server';
import { useI18n } from '../i18n/context';

export function NewMemberNotes({ server, admin }: { server: AdminServer; admin: Administration }) {
  const { t } = useI18n();
  const { me, members, channels } = server.state;
  if (me?.role === 'newMember') {
    const key = channels.length > 0 ? 'shell.newMember' : 'shell.newMemberWaiting';
    return <p className="note sidebar__notice">{t(key)}</p>;
  }
  const waiting = [...members.values()].filter((member) => member.role === 'newMember').length;
  if (!canSkipApproval(me) || waiting === 0) {
    return null;
  }
  return (
    <p className="note sidebar__notice" role="status">
      {t('shell.waiting', { count: waiting })}{' '}
      <button
        type="button"
        className="text-button"
        onClick={() => admin.open({ kind: 'settings', section: 'members' })}
      >
        {t('shell.review')}
      </button>
    </p>
  );
}
