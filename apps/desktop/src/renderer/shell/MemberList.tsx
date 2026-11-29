// Who belongs to the server, online first.

import type { Member, PresenceStatus } from '@partycast/protocol';

import { useI18n } from '../i18n/context';
import type { Translate } from '../i18n/types';
import { presenceOf, type ServerState } from '../store/server-state';
import { Avatar } from './Avatar';

export interface MemberListProps {
  readonly state: ServerState;
  /** Closes the list where it shows over the conversation: on Escape. */
  readonly close?: () => void;
}

export function MemberList({ state, close }: MemberListProps) {
  const { t, locale } = useI18n();
  const members = [...state.members.values()].sort((a, b) =>
    a.nickname.localeCompare(b.nickname, locale),
  );
  const online = members.filter((member) => state.online.has(member.id));
  const offline = members.filter((member) => !state.online.has(member.id));
  const shared = { me: state.me?.id, presence: (memberId: number) => presenceOf(state, memberId) };
  const groups = [
    { key: 'online', title: t('shell.online', { count: online.length }), members: online },
    { key: 'offline', title: t('shell.offline', { count: offline.length }), members: offline },
  ];
  return (
    <aside
      id="members"
      className="members"
      aria-labelledby="members-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && close) {
          close();
        }
      }}
    >
      <h2 id="members-title" className="section-title">
        {t('shell.members')}{' '}
        <span className="section-title__count">
          {t('shell.memberCount', { count: members.length })}
        </span>
      </h2>
      {groups.map(({ key, ...group }) => (
        <MemberGroup key={key} group={{ ...group, ...shared }} />
      ))}
    </aside>
  );
}

interface MemberGroupProps {
  readonly title: string;
  readonly members: readonly Member[];
  readonly me: number | undefined;
  readonly presence: (memberId: number) => PresenceStatus;
}

function MemberGroup({ group }: { group: MemberGroupProps }) {
  if (group.members.length === 0) {
    return null;
  }
  // Offline members are dimmed.
  const offline = group.members.every((member) => group.presence(member.id) === 'offline');
  return (
    <section className={offline ? 'members__group members__group--offline' : 'members__group'}>
      <h3 className="members__heading">{group.title}</h3>
      <ul className="members__list">
        {group.members.map((member) => (
          <MemberItem
            key={member.id}
            member={member}
            mark={{ me: member.id === group.me, presence: group.presence(member.id) }}
          />
        ))}
      </ul>
    </section>
  );
}

interface MemberMark {
  readonly me: boolean;
  readonly presence: PresenceStatus;
}

function MemberItem({ member, mark }: { member: Member; mark: MemberMark }) {
  const { t, formatDate } = useI18n();
  return (
    <li className="member" title={t('shell.memberSince', { date: formatDate(member.joinedAt) })}>
      <Avatar name={member.nickname} presence={mark.presence} picture={member.avatar} />
      <span className="member__name">
        {mark.me ? t('shell.you', { name: member.nickname }) : member.nickname}
      </span>
      {mark.presence === 'idle' ? (
        <span className="visually-hidden">, {t('presence.idle')}</span>
      ) : null}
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
