// Who belongs to the server, online first.

import type { Member } from '@partycast/protocol';

import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import type { ServerState } from '../store/server-state';
import { initials } from './initials';

export function MemberList({ state }: { state: ServerState }) {
  const { t, locale } = useI18n();
  const members = [...state.members.values()].sort((a, b) =>
    a.nickname.localeCompare(b.nickname, locale),
  );
  const online = members.filter((member) => state.online.has(member.id));
  const offline = members.filter((member) => !state.online.has(member.id));
  const me = state.me?.id;
  return (
    <aside className="members" aria-labelledby="members-title">
      <h2 id="members-title" className="section-title">
        {t('shell.members')}{' '}
        <span className="section-title__count">
          {t('shell.memberCount', { count: members.length })}
        </span>
      </h2>
      <MemberGroup
        group={{
          title: t('shell.online', { count: online.length }),
          members: online,
          me,
          online: true,
        }}
      />
      <MemberGroup
        group={{
          title: t('shell.offline', { count: offline.length }),
          members: offline,
          me,
          online: false,
        }}
      />
    </aside>
  );
}

interface MemberGroupProps {
  readonly title: string;
  readonly members: readonly Member[];
  readonly me: number | undefined;
  /** Offline members are dimmed. */
  readonly online: boolean;
}

function MemberGroup({ group }: { group: MemberGroupProps }) {
  if (group.members.length === 0) {
    return null;
  }
  return (
    <section className={group.online ? 'members__group' : 'members__group members__group--offline'}>
      <h3 className="members__heading">{group.title}</h3>
      <ul className="members__list">
        {group.members.map((member) => (
          <MemberItem key={member.id} member={member} isMe={member.id === group.me} />
        ))}
      </ul>
    </section>
  );
}

function MemberItem({ member, isMe }: { member: Member; isMe: boolean }) {
  const { t, formatDate } = useI18n();
  return (
    <li className="member" title={t('shell.memberSince', { date: formatDate(member.joinedAt) })}>
      <span className="chip" aria-hidden="true">
        {initials(member.nickname)}
      </span>
      <span className="member__name">
        {isMe ? t('shell.you', { name: member.nickname }) : member.nickname}
      </span>
      {member.role === 'member' ? null : (
        <span className="member__role">{roleLabel(t, member.role)}</span>
      )}
    </li>
  );
}

/** Roles a newer server adds read as plain members. */
export function roleLabel(t: Translate, role: string): string {
  switch (role) {
    case 'owner':
      return t('roles.owner');
    case 'admin':
      return t('roles.admin');
    case 'moderator':
      return t('roles.moderator');
    default:
      return t('roles.member');
  }
}
