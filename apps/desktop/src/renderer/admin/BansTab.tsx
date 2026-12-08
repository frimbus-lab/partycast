// The people banned from the server, newest first, with a way to lift each ban the
// signed-in moderator ranks above (chat.md §9). Bans have no realtime events, so the
// list reloads after every change here; lifting a ban already lifted is a `not_found`
// that the reloaded list resolves. Lifting lets the person join again, with an
// invitation, so it asks nothing: nobody is removed by it.

import type { Ban } from '@partycast/protocol';
import { ShieldCheck, Undo2 } from 'lucide-react';
import { useRef } from 'react';
import { useRequest } from '../app/useRequest';
import { useI18n } from '../i18n/context';
import { failureMessage } from '../i18n/failures';
import { Button } from '../ui/buttons';
import { FieldError } from '../ui/fields';
import { Icon } from '../ui/Icon';
import { EmptyState } from '../ui/placeholders';
import { unban } from './api';
import { Loading } from './Feedback';
import { adminRoleLabel, canRemove } from './roles';
import type { TabProps } from './server';
import { useBans } from './useAdminData';
import { useDateTime } from './useDateTime';

export function BansTab({ server }: TabProps) {
  const { t } = useI18n();
  const { list, reload } = useBans(server.connection.rest);
  const heading = useRef<HTMLHeadingElement>(null);
  const settled = () => {
    heading.current?.focus();
    reload();
  };
  return (
    <>
      <h3 ref={heading} className="admin-heading" tabIndex={-1}>
        {t('admin.bans.list')}
      </h3>
      <Loading loaded={list} retry={reload}>
        {(bans) =>
          bans.length === 0 ? (
            <EmptyState icon={ShieldCheck} title={t('admin.bans.none')} />
          ) : (
            <ul className="admin-list">
              {bans.map((ban) => (
                <BanRow key={ban.id} server={server} ban={ban} settled={settled} />
              ))}
            </ul>
          )
        }
      </Loading>
    </>
  );
}

interface BanRowProps extends TabProps {
  readonly ban: Ban;
  settled(): void;
}

function BanRow({ server, ban, settled }: BanRowProps) {
  const { t } = useI18n();
  const request = useRequest();
  const name = ban.nickname;
  const allowed = canRemove(server.state.me, { id: ban.memberId, role: ban.role });
  const lift = () => request.run(() => unban(server.connection.rest, ban.id), settled, settled);
  const refused =
    request.failure && t('admin.bans.failed', { name, reason: failureMessage(t, request.failure) });
  return (
    <li className="admin-list__item">
      <div className="admin-list__row">
        <span className="admin-list__name">
          {name}
          <span className="admin-list__meta"> · {adminRoleLabel(t, ban.role)}</span>
        </span>
        <BanDetail server={server} ban={ban} />
        {allowed ? (
          <Button
            small
            aria-label={t('admin.bans.unbanLabel', { name })}
            disabled={request.pending}
            onClick={lift}
          >
            <Icon icon={Undo2} />
            {t(request.pending ? 'admin.bans.unbanning' : 'admin.bans.unban')}
          </Button>
        ) : null}
      </div>
      <FieldError text={refused} />
    </li>
  );
}

/** When, and by whom: a current member, or the nickname kept for a former one. */
function BanDetail({ server, ban }: Omit<BanRowProps, 'settled'>) {
  const { t } = useI18n();
  const date = useDateTime()(ban.bannedAt);
  const by = ban.bannedBy === undefined ? undefined : server.state.members.get(ban.bannedBy);
  const name = by?.nickname ?? ban.bannedByNickname;
  const text =
    name === undefined
      ? t('admin.bans.bannedOn', { date })
      : t('admin.bans.bannedBy', { name, date });
  return <span className="admin-list__meta">{text}</span>;
}
